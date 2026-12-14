import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const safeProcessCode=code=>code==='ENOENT'?'MODEL_BINARY_MISSING':code==='EACCES'?'MODEL_BINARY_NOT_EXECUTABLE':'MODEL_PROCESS_ERROR';
export class LocalModel{
 constructor({base='http://127.0.0.1:8191',root=process.cwd(),spawnImpl=spawn,fetchImpl=fetch,now=Date.now}={}){this.base=base;this.root=root;this.spawnImpl=spawnImpl;this.fetchImpl=fetchImpl;this.now=now;this.process=null;this.key=randomBytes(24).toString('hex');this.ready=false;this.lastError=null;this.peakCombinedKiB=0;this.memoryMonitor=null;this.startup={state:'not_started',stage:'idle',code:null,attempts:0,last_http_status:null,exit_code:null,signal:null,elapsed_ms:0};}
 diagnostics(){return {...this.startup,peak_combined_memory_kib:this.peakCombinedKiB};}
 failStartup(code){this.startup={...this.startup,state:'failed',code,elapsed_ms:Math.max(0,this.now()-(this.startAt||this.now()))};this.lastError=code;this.ready=false;}
 async start(){
  if(this.startup.state==='starting')throw Error('MODEL_START_ALREADY_RUNNING');
  this.startAt=this.now();this.startup={state:'starting',stage:'spawn',code:null,attempts:0,last_http_status:null,exit_code:null,signal:null,elapsed_ms:0};
  const binary=path.join(this.root,'.athlys-runtime/llama-b12420/llama-server'),model=path.join(this.root,'.athlys-model/model.gguf');
  const args=['-m',model,'-c','1024','-b','8','-ub','4','-t','1','-tb','1','-np','1','--no-warmup','--no-repack','--cache-ram','0','--no-cache-prompt','--ctx-checkpoints','0','--reasoning','off','--no-context-shift','--host','127.0.0.1','--port','8191','--api-key',this.key];
  try{this.process=this.spawnImpl(binary,args,{stdio:'ignore'});}catch(error){this.failStartup(safeProcessCode(error?.code));throw Error(this.startup.code);}
  this.process.on('error',error=>{if(['starting','ready'].includes(this.startup.state)){this.failStartup(safeProcessCode(error?.code));}});
  this.process.on('exit',(code,signal)=>{this.ready=false;this.startup.exit_code=Number.isInteger(code)?code:null;this.startup.signal=typeof signal==='string'?signal:null;if(['starting','ready'].includes(this.startup.state))this.failStartup('MODEL_PROCESS_EXITED');});
  this.startup.stage='waiting_for_health';
  for(let attempt=0;attempt<240;attempt++){
   if(this.startup.state==='failed'||this.process.exitCode!==null)throw Error(this.startup.code||'MODEL_PROCESS_EXITED');
   this.startup.attempts=attempt+1;
   try{const r=await this.fetchImpl(this.base+'/health',{headers:{Authorization:'Bearer '+this.key},signal:AbortSignal.timeout(1500)});if(this.startup.state==='failed'||this.process.exitCode!==null)throw Error(this.startup.code||'MODEL_PROCESS_EXITED');this.startup.last_http_status=r.status;if(r.ok){this.ready=true;await this.memory();this.startup={...this.startup,state:'ready',stage:'ready',code:null,elapsed_ms:Math.max(0,this.now()-this.startAt)};this.memoryMonitor=setInterval(()=>this.memory().catch(()=>{}),1000);this.memoryMonitor.unref();return this.diagnostics();}}
   catch(error){if(this.startup.state==='failed')throw Error(this.startup.code);if(error?.message==='MODEL_MEMORY_BUDGET')throw error;}
   await delay(500);
  }
  this.failStartup('MODEL_HEALTH_TIMEOUT');this.close();throw Error('MODEL_HEALTH_TIMEOUT');
 }
 async memory(){
  let child=0;try{const s=await readFile('/proc/'+this.process.pid+'/status','utf8');child=Number(/^VmRSS:\\s+(\\d+)/m.exec(s)?.[1]||0);}catch{}
  const combined=child+Math.ceil(process.memoryUsage().rss/1024);this.peakCombinedKiB=Math.max(this.peakCombinedKiB,combined);
  // Reserve 24 MiB below the free plan's 512 MiB; fail closed under memory pressure.
  if(combined>488*1024){this.failStartup('MODEL_MEMORY_BUDGET');this.close();throw Error('MODEL_MEMORY_BUDGET');}
  return combined;
 }
 async complete(messages,{schema,maxTokens=112}={}){
  if(!this.ready)throw Error('MODEL_NOT_READY');
  await this.memory();
  const body={messages,max_tokens:maxTokens,temperature:0,stream:false,chat_template_kwargs:{enable_thinking:false}};
  if(schema)body.response_format={type:'json_object',schema};
  const r=await this.fetchImpl(this.base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.key},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
  if(!r.ok)throw Error(r.status===400?'MODEL_CONTEXT_LIMIT':'MODEL_UNAVAILABLE');
  const j=await r.json();await this.memory();const value=j.choices?.[0]?.message?.content;
  if(typeof value!=='string'||j.choices[0].finish_reason!=='stop'||value.length>2200||/<\\/?think>/.test(value))throw Error('MODEL_INCOMPLETE_OUTPUT');
  if(!schema)return value.trim();
  try{return JSON.parse(value);}catch{throw Error('MODEL_INVALID_JSON');}
 }
 close(){clearInterval(this.memoryMonitor);this.ready=false;if(this.process&&this.process.exitCode===null)this.process.kill('SIGTERM');}
}
