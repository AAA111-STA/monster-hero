const publishName = 'gee_publish_layer';
const publishTool = {
  name: publishName,
  description: '将 geeViz 的 Map.addLayer 结果同步到 GIS Studio 地图。默认最近一层，可指定图层名称。',
  inputSchema: {
    type: 'object',
    properties: { layerName: { type: 'string' }, session_id: { type: 'string' } },
  },
};
export function combinedGee(studio, viz) {
  const info = {
    ...studio.info,
    tools: [...viz.info.tools, publishTool, ...studio.info.tools],
    instructions:
      'Use geeViz run_code for stateful Python analysis. Map.addLayer outputs can be published via gee_publish_layer. Use gee_export_geotiff with a published layerName and bounds for a local GIS Studio raster. gee_run_code operates in a separate local Studio Python namespace.',
  };
  return { ...studio, info, viz };
}
function readText(response) {
  const raw = response.content?.find((c) => c.type === 'text')?.text;
  if (response.isError) throw new Error(raw || 'geeViz 调用失败');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = response.structuredContent;
  }
  if (typeof data?.result === 'string' && data.stdout === undefined) data = JSON.parse(data.result);
  if (!data) throw new Error('geeViz 未返回执行结果');
  if (data.success === false || data.error)
    throw new Error(String(data.error || data.stderr || 'geeViz 运行失败').slice(-800));
  return data;
}
export async function callGee({ studio, viz, engine, name, args, workspace }) {
  const run = (session, name, args) => session.request('tools/call', { name, arguments: args });
  const publish = async (layerName) => {
    const source = [
      'import json as _studio_json',
      '_studio_pick = ' + JSON.stringify(layerName || ''),
      '_studio_items = [x for x in Map.idDictList if not _studio_pick or x.get("name")==_studio_pick]',
      'if not _studio_items: raise ValueError("geeViz 当前会话中没有匹配图层")',
      '_studio_entry = _studio_items[-1]',
      'print("STUDIO_JSON " + _studio_json.dumps({k:_studio_entry.get(k) for k in ["name","item","viz","visible","function"]},ensure_ascii=False))',
    ].join('\n');
    const extracted = readText(await run(viz, 'run_code', { code: source, session_id: args.session_id }));
    const serialized = extracted.stdout?.split('\n').find((line) => line.startsWith('STUDIO_JSON '));
    if (!serialized) throw new Error('未能读取 geeViz 图层，请检查当前会话。');
    let entry;
    try {
      entry = JSON.parse(serialized.slice(12));
    } catch {
      throw new Error('图层描述不完整，请改用平台 gee_run_code 运行。');
    }
    const data = await engine('/gee/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry, workspace }),
    });
    return data.layerName;
  };
  if (name === publishName) {
    const layerName = await publish(args.layerName);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ ok: true, layerName, studioSync: true, mapViewHint: { geeUsed: true } }),
        },
      ],
    };
  }
  if (studio.tools.some((t) => t.name === name)) return run(studio, name, args);
  const result = await run(viz, name, args);
  if (name !== 'run_code' || result.isError || !/\bMap\s*\.\s*addLayer\s*\(/.test(args.code || ''))
    return result;
  const data = readText(result);
  try {
    // Auto-publish the most recent layer. Other layers remain available by name.
    data.studioLayer = await publish('');
    data.studioSync = true;
    data.mapViewHint = { geeUsed: true };
  } catch (e) {
    data.studioError = '计算结束，但图层同步失败。' + e.message;
    result.isError = true;
  }
  return { ...result, structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
}
