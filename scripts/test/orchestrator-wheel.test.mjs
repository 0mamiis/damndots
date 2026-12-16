import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../desktop-features/orchestrator-ui.js',import.meta.url),'utf8');
const wheel=source.slice(source.indexOf('/* damndots wheel control:'));
const binding=zone=>({on:true,key:'none',zone});

test('main picker scroll over thinking wins when the animated model label overlaps it',()=>{
 const makeLabel=(left,right,hidden=false)=>({
  getBoundingClientRect:()=>({left,right,width:right-left}),
  closest:selector=>selector.includes('.invisible')&&hidden?{}:null,
  checkVisibility:()=>!hidden,
  hasAttribute:()=>false,
  contains(target){return target===this},
 });
 const hidden=makeLabel(160,190,true),model=makeLabel(100,144),thinking=makeLabel(140,170);
 const picker={
  hasAttribute:()=>false,getAttribute:name=>name==='data-composer-navigation-target'?'reasoning':null,
  querySelectorAll(selector){
   if(selector==='[data-codex-model-blur-label]')return [model];
   if(selector.startsWith('[class*="ModelPickerTriggerLabel-"]'))return [hidden,thinking];
   return [];
  },
 };
 const models=['opus','sonnet'].map(model=>({model,supportedReasoningEfforts:['medium','high']}));
 const changes=[];
 picker.__codexInst={
  models:{models},
  sel:{modelSettings:{model:'opus',reasoningEffort:'medium'},
   setModelAndReasoningEffort:(...args)=>changes.push(['thinking',...args]),
   selectComposerModelAndReasoningEffort:model=>changes.push(['model',model])},
 };
 let handler,time=100;
 const window={addEventListener:(event,listener)=>{if(event==='wheel')handler=listener}};
 runInNewContext(wheel,{window,setInterval(){},Date:{now:()=>time+=100}});
 window.__codexScrollControls={enabled:true,thinking:binding('thinking'),model:binding('model')};
 model.closest=selector=>selector==='button'?picker:null;
 function scroll(x,deltaY){
  handler({target:model,clientX:x,deltaY,preventDefault(){},stopPropagation(){}});
 }
 scroll(141,-100);
 scroll(115,100);
 assert.deepEqual(changes,[['thinking','opus','high'],['model','sonnet']]);
});

test('main picker scroll falls back to populated global models when inst.models is still empty',()=>{
 const picker={
  hasAttribute:()=>false,getAttribute:name=>name==='data-composer-navigation-target'?'reasoning':null,
  querySelectorAll:()=>[],
 };
 const models=['opus','sonnet'].map(model=>({model,supportedReasoningEfforts:['medium','high']}));
 const changes=[];
 picker.__codexInst={
  models:{models:undefined,modelId:'opus'},
  sel:{modelSettings:{model:'opus',reasoningEffort:'medium'},
   setModelAndReasoningEffort:(...args)=>changes.push(['thinking',...args]),
   selectComposerModelAndReasoningEffort:model=>changes.push(['model',model])},
 };
 let handler,time=100;
 const window={
  addEventListener:(event,listener)=>{if(event==='wheel')handler=listener},
  __codexPickerModels:{main:{models,modelId:'opus'}},
 };
 runInNewContext(wheel,{window,setInterval(){},Date:{now:()=>time+=100}});
 window.__codexScrollControls={enabled:true,thinking:binding('any'),model:binding('any')};
 handler({target:{closest:s=>s==='button'?picker:null},clientX:10,deltaY:-100,preventDefault(){},stopPropagation(){}});
 window.__codexScrollControls={enabled:true,thinking:{on:false,key:'none',zone:'any'},model:binding('any')};
 handler({target:{closest:s=>s==='button'?picker:null},clientX:10,deltaY:100,preventDefault(){},stopPropagation(){}});
 assert.deepEqual(changes,[['thinking','opus','high'],['model','sonnet']]);
});

test('main picker requires 3 consecutive scrolls to enter persistent and exits in 1 scroll',()=>{
 const picker={
  hasAttribute:()=>false,getAttribute:name=>name==='data-composer-navigation-target'?'reasoning':null,
  querySelectorAll:()=>[],
 };
 const models=[{model:'neon',supportedReasoningEfforts:['high','ultra','persistent']}];
 const changes=[];
 const modelSettings={model:'neon',reasoningEffort:'high'};
 picker.__codexInst={
  models:{models},
  sel:{modelSettings,
   setModelAndReasoningEffort:(model,effort)=>{modelSettings.reasoningEffort=effort;changes.push([model,effort]);},
   selectComposerModelAndReasoningEffort:()=>{}},
 };
 let handler,time=100;
 const window={addEventListener:(event,listener)=>{if(event==='wheel')handler=listener}};
 runInNewContext(wheel,{window,setInterval(){},Date:{now:()=>time+=100}});
 window.__codexScrollControls={enabled:true,thinking:binding('any')};
 const scroll=deltaY=>handler({target:{closest:s=>s==='button'?picker:null},clientX:10,deltaY,preventDefault(){},stopPropagation(){}});
 scroll(-100); // high -> ultra (1 scroll)
 scroll(-100); // persistent 1/3
 scroll(-100); // persistent 2/3
 assert.deepEqual(changes,[['neon','ultra']]);
 scroll(-100); // persistent 3/3 -> persistent
 assert.deepEqual(changes,[['neon','ultra'],['neon','persistent']]);
 scroll(100); // persistent -> ultra (1 scroll)
 assert.deepEqual(changes,[['neon','ultra'],['neon','persistent'],['neon','ultra']]);
 // 2 scrolls up, then scroll down resets counter
 scroll(-100);
 scroll(-100);
 scroll(100); // ultra -> high
 scroll(-100); // high -> ultra
 scroll(-100); // persistent 1/3
 scroll(-100); // persistent 2/3
 assert.equal(modelSettings.reasoningEffort,'ultra');
 scroll(-100); // persistent 3/3
 assert.equal(modelSettings.reasoningEffort,'persistent');
});

test('main picker resets persistent scroll counter after pause and subagent picker still excludes persistent',()=>{
 const mainPicker={
  hasAttribute:()=>false,getAttribute:name=>name==='data-composer-navigation-target'?'reasoning':null,
  querySelectorAll:()=>[],
 };
 const subPicker={
  hasAttribute:name=>name==='data-codex-subagent-trigger',getAttribute:()=>null,
  querySelectorAll:()=>[],
 };
 const models=[{model:'neon',supportedReasoningEfforts:['high','ultra','persistent']}];
 const mainSettings={model:'neon',reasoningEffort:'ultra'};
 const subSettings={model:'neon',reasoningEffort:'ultra'};
 const mainChanges=[],subChanges=[];
 mainPicker.__codexInst={
  models:{models},
  sel:{modelSettings:mainSettings,
   setModelAndReasoningEffort:(model,effort)=>{mainSettings.reasoningEffort=effort;mainChanges.push([model,effort]);}},
 };
 subPicker.__codexInst={
  models:{models},
  sel:{modelSettings:subSettings,
   setModelAndReasoningEffort:(model,effort)=>{subSettings.reasoningEffort=effort;subChanges.push([model,effort]);}},
 };
 let handler,time=100;
 const window={addEventListener:(event,listener)=>{if(event==='wheel')handler=listener}};
 runInNewContext(wheel,{window,setInterval(){},Date:{now:()=>time}});
 window.__codexScrollControls={enabled:true,thinking:binding('any')};
 const scroll=(picker,deltaY)=>{time+=100;handler({target:{closest:s=>s==='button'?picker:null},clientX:10,deltaY,preventDefault(){},stopPropagation(){}});};
 scroll(mainPicker,-100); // 1/3
 scroll(mainPicker,-100); // 2/3
 time+=3000; // pause > 2500ms resets counter
 scroll(mainPicker,-100); // 1/3 again
 scroll(mainPicker,-100); // 2/3
 assert.deepEqual(mainChanges,[]);
 scroll(mainPicker,-100); // 3/3 -> persistent
 assert.deepEqual(mainChanges,[['neon','persistent']]);
 // Subagent picker must never enter persistent even after 4 scrolls up
 scroll(subPicker,-100);scroll(subPicker,-100);scroll(subPicker,-100);scroll(subPicker,-100);
 assert.deepEqual(subChanges,[]);
});
