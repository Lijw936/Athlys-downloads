import {createServer} from '../athlys-free-external/server.mjs';
import {LocalModel} from './model.mjs';import {GenerativeEngine} from './engine.mjs';
const model=new LocalModel(),engine=new GenerativeEngine(model);
const server=createServer({inferImpl:(task,text,actor,request)=>engine.request(task,text,actor,request),healthProvider:()=>engine.health()});
server.requestTimeout=30000;server.headersTimeout=10000;server.maxHeadersCount=30;
server.listen(Number(process.env.PORT||10000),'0.0.0.0');
if(process.env.ATHLYS_MODEL_USAGE==='research_trial'&&process.env.ATHLYS_FREE_ONLY==='true'){
 model.start().then(()=>engine.selfTest()).then(canary=>{
  console.info(JSON.stringify({event:'athlys_model_startup',state:'ready',diagnostics:model.diagnostics(),canary:{passed:canary.passed,implicit_intensity_passed:canary.implicit_intensity_passed,projection_narrative_passed:canary.projection_narrative_passed}}));
 }).catch(error=>{
  engine.accepting=false;
  const code=model.diagnostics().code||(['MODEL_CANARY_FAILED','NARRATIVE_REJECTED'].includes(error?.message)?error.message:'MODEL_SELF_TEST_FAILED');
  if(model.diagnostics().state==='ready'){model.startup.stage='canary';model.failStartup(code);}
  const diagnostics=model.diagnostics();
  console.warn(JSON.stringify({event:'athlys_model_startup',state:'fallback',code,diagnostics}));
  model.close();
 });
}
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{engine.accepting=false;model.close();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),3000).unref();});
