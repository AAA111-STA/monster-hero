import { createInterface } from 'node:readline';
const id = process.argv[2];
const base = 'http://127.0.0.1:' + Number(process.env.GIS_STUDIO_AGENT_PORT || 18766);
async function request(method, params = {}) {
  const r = await fetch(base + '/mcp/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GIS-Token': process.env.GIS_STUDIO_ENGINE_TOKEN || '' },
    body: JSON.stringify({ id, method, name: params.name, args: params.arguments || {} }),
    signal: AbortSignal.timeout(205000),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Studio bridge unavailable');
  return data;
}
const send = (v) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...v }) + '\n');
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', async (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
    if (msg.id == null) return;
    let result;
    if (msg.method === 'initialize') {
      const info = await request('tools');
      result = {
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: info.serverInfo || { name: id, version: '1.0' },
        instructions:
          id === 'geeviz'
            ? 'GEE via geeViz. Check env_info before cloud operations. Use the documented tool schemas. To return a local file specify an output path in {{output}}/.'
            : info.instructions,
      };
    } else if (msg.method === 'tools/list') result = { tools: (await request('tools')).tools };
    else if (msg.method === 'tools/call') result = await request('relay', msg.params);
    else if (msg.method === 'ping') result = {};
    else return send({ id: msg.id, error: { code: -32601, message: 'Method not found' } });
    send({ id: msg.id, result });
  } catch (e) {
    send({ id: msg?.id ?? null, error: { code: -32603, message: e.message } });
  }
});
