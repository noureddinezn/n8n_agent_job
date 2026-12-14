import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const root=process.cwd(),dir=path.join(root,'n8n-workflows');
const cfg=fs.readFileSync(path.join(os.homedir(),'.codex','config.toml'),'utf8');
const line=cfg.split(/\r?\n/).find(x=>x.trim().startsWith('N8N_API_KEY'));
const key=line?.split('=').slice(1).join('=').trim().replace(/^['"]|['"]$/g,'');if(!key)throw Error('N8N_API_KEY missing');
const url='http://localhost:5678/api/v1/workflows/guQVyCUGlkquK67v',headers={'X-N8N-API-KEY':key,'Content-Type':'application/json'};
const response=await fetch(url,{headers});if(!response.ok)throw Error('GET '+response.status+' '+await response.text());
const w=await response.json(), byName=n=>w.nodes.find(x=>x.name===n);
const expand=byName('Expand Searches'), previous=byName('Fetch Previously Contacted Companies');
const query=previous.parameters.queryParameters.parameters.find(x=>x.name==='user_id');
query.value="={{ 'in.(' + $json.profiles.map(profile => profile.id).join(',') + ')' }}";
const code=byName('Check Pool Coverage');
code.parameters.jsCode=code.parameters.jsCode.replace("$('Fetch Previously Contacted Companies').all()","$('Fetch Previously Contacted Companies').all()");
function connect(from,to){w.connections[from]??={main:[]};w.connections[from].main??=[[]];w.connections[from].main[0]??=[];w.connections[from].main[0]=w.connections[from].main[0].filter(x=>x.node!==to);w.connections[from].main[0].push({node:to,type:'main',index:0})}
connect('Expand Searches','Fetch Previously Contacted Companies');
connect('Fetch Previously Contacted Companies','Fetch Cached Companies');
const payload={name:w.name,nodes:w.nodes,connections:w.connections,settings:w.settings};
fs.writeFileSync(path.join(dir,'04_Spontaneous_Company_Scraper.json'),JSON.stringify(payload,null,2)+'\n');
const put=await fetch(url,{method:'PUT',headers,body:JSON.stringify(payload)}),text=await put.text();console.log('PUT',put.status,put.statusText);if(!put.ok)throw Error(text);
