import test from 'node:test';
import assert from 'node:assert/strict';
import { callDualGis, publishDualGis, studioGisInfo } from '../agent-bridge/dual-gis.mjs';

function session(responses) {
  const calls = [];
  return {
    calls,
    async request(method, params) {
      assert.equal(method, 'tools/call');
      calls.push(params);
      const data = responses.shift();
      assert.ok(data);
      return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    },
  };
}
const job = { id:'job1', task_id:'task1', status:'running', execution_mode:'visible' };
const success = { ...job, status:'succeeded', result:{ output_path:'output.shp' } };
const pending = { state:'active', id:'task1', ready_to_execute:false, preparation_job_id:'job1' };
test('cold start waits for the requested application and native preparation', async () => {
  const native = session([
    {state:'starting', application:'arcgis_pro'},
    {sessions:[{application:'arcmap'}]}, {sessions:[{application:'arcgis_pro'}]},
    pending, job, success,
  ]);
  const reply = await callDualGis(native, 'gis_begin_task', {application:'arcgis_pro'}, {wait:async()=>{}});
  assert.deepEqual(native.calls.map(c=>c.name), ['gis_begin_task','gis_list_sessions','gis_list_sessions','gis_begin_task','gis_get_job','gis_get_job']);
  assert.equal(native.calls[3].arguments.execution_mode, 'background');
  assert.equal(reply.structuredContent.id, 'task1');
  assert.equal(JSON.parse(reply.content[0].text).ready_to_execute, true);
});
test('ArcMap waits for the MXD, then verifies the actual map before returning the task', async () => {
  const bind = {state:'active', id:'map-task', ready_to_execute:true, execution_mode:'background'};
  const native = session([
    {state:'starting', application:'arcmap'},
    {sessions:[{application:'arcmap', window_title:''}]},
    {sessions:[{application:'arcmap', window_title:'qa.mxd - ArcMap'}]},
    bind, {...job, status:'queued', execution_mode:'background'},
    {...job, status:'failed', error:'未将对象引用设置到对象的实例。'},
    {...success, result:{application:'arcmap',active_map:'Layers',project_path:'qa.mxd'}},
  ]);
  const reply = await callDualGis(native,'gis_begin_task',{application:'arcmap'},{wait:async()=>{}});
  assert.deepEqual(reply.structuredContent,bind);
  assert.deepEqual(native.calls.map(c=>c.name),[
    'gis_begin_task','gis_list_sessions','gis_list_sessions','gis_begin_task',
    'gis_get_context','gis_get_job','gis_get_context',
  ]);
});
test('ArcMap does not mark an unreadable document ready or leak a failed task', async () => {
  const native = session([
    {state:'active', id:'test-task', ready_to_execute:true},
    {...job,status:'session_unavailable'}, {state:'ended'},
  ]);
  const reply=await callDualGis(native,'gis_begin_task',{application:'arcmap'});
  assert.equal(reply.structuredContent.ready_to_execute,false);
  assert.match(reply.structuredContent.error,/ArcMap/);
  assert.equal(native.calls.at(-1).name,'gis_end_task');
});
test('a slow operation is submitted only once, and polling returns final data', async () => {
  const native = session([job, job, success]);
  const reply = await callDualGis(native,'gis_buffer_selected',{});
  assert.deepEqual(native.calls.map(c=>c.name), ['gis_buffer_selected','gis_get_job','gis_get_job']);
  for (const call of native.calls.slice(1)) {
    assert.equal(call.arguments.job_id, 'job1');
    assert.ok(call.arguments.wait_seconds<=20);
  }
  assert.deepEqual(reply.structuredContent, success);
});
test('Studio overrides upstream window activation and waits for background output', async () => {
  for (const name of ['gis_begin_task', 'gis_open_application']) {
    const info = studioGisInfo({ tools:[{ name, inputSchema:{ properties:{execution_mode:{default:'visible'},application:{}}, required:['application'] } }] });
    assert.deepEqual(info.tools[0].inputSchema.properties, {application:{}});
    for (const args of [{}, {execution_mode:'visible'}]) {
      const native = session([{ready_to_execute:true}]);
      await callDualGis(native, name, args);
      assert.equal(native.calls[0].arguments.execution_mode, 'background');
    }
  }
  const native = session([{...job,status:'queued',execution_mode:'background'}, {...success,execution_mode:'background'}]);
  const reply = await callDualGis(native,'gis_buffer_selected',{});
  assert.equal(reply.structuredContent.status,'succeeded');
  assert.deepEqual(native.calls.map(c=>c.name), ['gis_buffer_selected','gis_get_job']);
});
test('timeouts and manual status checks keep the job id', async () => {
  for (const [name, mode, budget] of [['gis_create_project','visible',0],['gis_get_job','visible',500],['gis_run_geoprocessing','background',0]]) {
    const native = session([{...job, execution_mode:mode}]);
    const reply = await callDualGis(native, name, {}, {budget});
    assert.equal(native.calls.length, 1);
    assert.equal(reply.structuredContent.job_id, 'job1');
  }
});
test('lost desktop session reports a failure, including during preparation', async () => {
  for (const initial of [pending, job]) {
    const native = session([initial, {...job,status:'session_unavailable'}]);
    const reply = await callDualGis(native,'gis_select_session',{});
    assert.equal(reply.structuredContent.error,'session_unavailable');
  }
});
test('only successful spatial outputs publish, once, in the originating workspace', async () => {
  const requests = [];
  const publish = (name,payload) => publishDualGis({
    name, payload, workspace:'one',
    collectFiles: items => items.flat().filter(Boolean),
    async engine(route, options) {
      requests.push([route,JSON.parse(options.body)]);
      return {ok:true,layer:{id:'one'}};
    },
  });
  await publish('gis_get_job',success);
  await publish('gis_buffer_selected',{...success,status:'failed'});
  await publish('gis_get_context',success);
  await publish('gis_buffer_selected',job);
  assert.equal(requests.length,0);
  const info=await publish('gis_buffer_selected',success);
  assert.equal(info.studioSync,true);
  assert.deepEqual(requests,[['/load-file',{workspace:'one',path:'output.shp'}]]);
  const gp=await publish('gis_run_geoprocessing',{...success,result:{outputs:['a.tif','b.shp','other.pdf']}});
  assert.deepEqual(gp.loadedFiles,['a.tif','b.shp']);
});
test('a failed import leaves the result available for manual recovery', async () => {
  const info = await publishDualGis({
    name:'gis_buffer_selected', payload:success, workspace:'one', collectFiles:()=>['output.shp'],
    engine:async()=>{throw new Error('workspace changed')},
  });
  assert.match(info.importWarning,/workspace changed/);
  assert.ok(!info.studioSync);
});
