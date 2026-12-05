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
