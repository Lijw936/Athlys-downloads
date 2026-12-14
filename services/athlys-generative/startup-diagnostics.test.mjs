import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {LocalModel} from './model.mjs';

test('missing llama binary is reported as a safe startup reason without leaking paths or keys',async()=>{
 const child=new EventEmitter();child.exitCode=null;child.pid=12345;child.kill=()=>{child.exitCode=0;};
 const model=new LocalModel({spawnImpl:()=>{queueMicrotask(()=>child.emit('error',Object.assign(new Error('private path detail'),{code:'ENOENT'})));return child;}});
 await assert.rejects(model.start(),/MODEL_BINARY_MISSING/);
 const diagnostic=model.diagnostics();
 assert.equal(diagnostic.state,'failed');
 assert.equal(diagnostic.stage,'waiting_for_health');
 assert.equal(diagnostic.code,'MODEL_BINARY_MISSING');
 assert.equal(diagnostic.attempts,0);
 assert.equal(JSON.stringify(diagnostic).includes('private path detail'),false);
 assert.equal(JSON.stringify(diagnostic).includes(model.key),false);
});

test('permission failure is normalized and never exposes operating-system error text',async()=>{
 const model=new LocalModel({spawnImpl:()=>{throw Object.assign(new Error('/private/runtime/llama-server denied'),{code:'EACCES'});}});
 await assert.rejects(model.start(),/MODEL_BINARY_NOT_EXECUTABLE/);
 assert.equal(model.diagnostics().code,'MODEL_BINARY_NOT_EXECUTABLE');
 assert.equal(JSON.stringify(model.diagnostics()).includes('/private/runtime'),false);
});

test('health diagnostics start in an explicit not-started state',()=>{
 const model=new LocalModel({spawnImpl:()=>{throw new Error('must not start');}});
 assert.deepEqual(model.diagnostics(),{state:'not_started',stage:'idle',code:null,attempts:0,last_http_status:null,exit_code:null,signal:null,elapsed_ms:0,peak_combined_memory_kib:0});
});
