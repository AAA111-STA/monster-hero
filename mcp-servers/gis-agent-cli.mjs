#!/usr/bin/env node
/**
 * GIS Studio Workbench CLI for agents (HTTP bridge to platform host tools).
 * Usage:
 *   node gis-agent-cli.mjs list
 *   node gis-agent-cli.mjs call <toolName> '<json args>'
 *   node gis-agent-cli.mjs call <toolName>          (reads JSON args from stdin, default {})
 *   node gis-agent-cli.mjs ui activity=toolbox layoutMode=split
 */
const BRIDGE_URL = process.env.GIS_STUDIO_BRIDGE_URL || 'http://127.0.0.1:18766';

async function main() {
  const argv = process.argv.slice(2);
  const cmd = (argv[0] || '').toLowerCase();
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log('GIS Studio Agent CLI');
    console.log('  list                                      List workbench tools');
    console.log('  call <tool> [jsonArgs]                    Call a workbench host tool');
    console.log('  ui key=value ...                          Shorthand for gis_ui_navigate');
    process.exit(0);
  }
  if (cmd === 'list') {
    const res = await studioRequest(`${BRIDGE_URL}/host-tools`);
    const data = await res.json();
    for (const t of data.tools || []) console.log(`${t.name}\t${t.description || ''}`);
    return;
  }
  if (cmd === 'call') {
    const name = argv[1];
    if (!name) throw new Error('Missing tool name');
    let args = {};
    if (argv[2]) {
      args = JSON.parse(argv[2]);
    } else if (!process.stdin.isTTY) {
      const chunks = [];
      for await (const ch of process.stdin) chunks.push(ch);
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw) args = JSON.parse(raw);
    }
    const res = await studioRequest(`${BRIDGE_URL}/host-tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, args }),
    });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    if (!res.ok || data.ok === false) process.exitCode = 1;
    return;
  }
  if (cmd === 'ui') {
    const args = {};
    for (const kv of argv.slice(1)) {
      const i = kv.indexOf('=');
      if (i < 0) continue;
      const k = kv.slice(0, i);
      const v = kv.slice(i + 1);
      if (v === 'true') args[k] = true;
      else if (v === 'false') args[k] = false;
      else args[k] = v;
    }
    const res = await studioRequest(`${BRIDGE_URL}/host-tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'gis_ui_navigate', args }),
    });
    console.log(JSON.stringify(await res.json(), null, 2));
    return;
  }
  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(String(err?.message || err));
  process.exit(1);
});

async function studioRequest(url, init = {}) {
  const headers = new Headers(init.headers);
  const token = process.env.GIS_STUDIO_ENGINE_TOKEN;
  if (token) headers.set('X-GIS-Token',token);
  const response = await fetch(url,{...init,headers});
  if (!response.ok) throw new Error((await response.json().catch(()=>null))?.error || `HTTP ${response.status}`);
  return response;
}
