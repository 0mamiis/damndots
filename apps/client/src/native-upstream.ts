/** Routing rules for the original desktop app: its own account/plugin/settings traffic stays on the real service,
 * while Dot-owned resources go to the Dots backend.
 */
export const UPSTREAM_ORIGIN='https://chatgpt.com';
const DOTS_PREFIXES=['/backend-api/tbo','/backend-api/messaging/','/backend-api/cloud-aeons','/backend-api/celsius/ws/user','/backend-api/wham/realtime/calls'];
export function isDotsRoute(path:string):boolean{
  return DOTS_PREFIXES.some(prefix=>path===prefix||path.startsWith(prefix.endsWith('/')?prefix:prefix+'/')||path.startsWith(prefix+'?'));
}
/** Dot attachments and outputs use local file ids; other files belong to the real account. */
export function isLocalFirstRoute(path:string):boolean{return path.startsWith('/backend-api/files/download/')||path.startsWith('/backend-api/files/content/');}
export const isStatsigRoute=(method:string|undefined,path:string)=>method==='POST'&&path==='/backend-api/wham/statsig/bootstrap';
export const isAccountCheckRoute=(method:string|undefined,path:string)=>method==='GET'&&path.startsWith('/backend-api/accounts/check/');
/** Codex 26.1027+ reads the account list through the workspace route; it needs the same Dots availability flags. */
export const isWhamAccountCheckRoute=(method:string|undefined,path:string)=>method==='GET'&&path==='/backend-api/wham/accounts/check';
/** Workspace/enterprise plans check account settings for Windows Computer use availability. */
export const isAccountSettingsRoute=(method:string|undefined,path:string)=>method==='GET'&&/^\/backend-api\/accounts\/[^/]+\/settings$/.test(path);
export const isUserSettingsRoute=(method:string|undefined,path:string)=>method==='GET'&&path==='/backend-api/settings/user';
/** Composer predictions use the local Dots configuration, not the signed-in account's upstream configuration. */
export const isComposerPredictionConfigRoute=(method:string|undefined,path:string)=>method==='GET'&&path==='/backend-api/wham/predictions/config';

/** Flags whose real-account value must win over the Dots server's self-hosted flag set. */
const REAL_ONLY_GATES=['3085093835'];
const object=(value:unknown):Record<string,any>|undefined=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:undefined;
/** Keeps the real account's feature flags and adds only the flags Dots needs. Returns undefined when hashes are incompatible. */
export function mergeStatsig(real:unknown,local:unknown):unknown|undefined{
  const realBody=object(real),localBody=object(local);if(!realBody||!localBody)return;
  const encoded=typeof realBody.statsigPayload==='string';
  let realPayload:any,localPayload:any;
  try{realPayload=encoded?JSON.parse(realBody.statsigPayload):realBody;localPayload=typeof localBody.statsigPayload==='string'?JSON.parse(localBody.statsigPayload):localBody;}catch{return;}
  if(!object(realPayload)||!object(localPayload?.feature_gates))return;
  if(realPayload.hash_used!=='djb2'||localPayload.hash_used!=='djb2')return;
  // The Dots server publishes a full self-hosted flag set for its isolated app. In the original app the real account decides
  // layout flags such as the Spaces navigation (it replaces the rail's usage meter), so those are never taken from Dots.
  const keep={...localPayload.feature_gates};for(const id of REAL_ONLY_GATES)delete keep[id];
  realPayload.feature_gates={...(object(realPayload.feature_gates)||{}),...keep};
  // Codex 26.1027 hides the Remote location picker behind 4114442250/3296668107, and 26.1212 hides
  // local Computer use behind 1506311413. Enable them in the local gateway.
  for(const id of ['4114442250','3296668107','1506311413','3693343337'])realPayload.feature_gates[id]={name:id,value:true,rule_id:'damndots-local',secondary_exposures:[],id_type:'userID'};
  return encoded?{...realBody,statsigPayload:JSON.stringify(realPayload)}:realPayload;
}
/** The account list stays real; only the Dots availability and eligibility flags are set, so a real plan that excludes Dots cannot lock the local Dot. */
export function enableDotsAccount(value:unknown):unknown{
  const body=object(value),accounts=object(body?.accounts);if(!body||!accounts)return value;
  const next:Record<string,any>={};
  for(const [id,entry] of Object.entries(accounts)){const item=object(entry),account=object(item?.account);next[id]=item&&account?{...item,account:{...account,tbo_config:{...(object(account.tbo_config)||{}),tbo_available:true,plan_eligible:true}}}:entry;}
  return {...body,accounts:next};
}
/** Same availability rule for the list-shaped workspace account response used by newer Codex builds. */
export function enableDotsWhamAccounts(value:unknown):unknown{
  const body=object(value);if(!body||!Array.isArray(body.accounts))return value;
  return {...body,accounts:body.accounts.map(item=>{const account=object(item);return account?{...account,tbo_config:{...(object(account.tbo_config)||{}),tbo_available:true,plan_eligible:true}}:item;})};
}
/** Enables Windows Computer use on workspace/enterprise accounts without altering other account settings. */
export function enableWindowsComputerUse(value:unknown):unknown{
  const body=object(value);if(!body)return value;
  return {...body,beta_settings:{...(object(body.beta_settings)||{}),windows_computer_use:true}};
}

/** Ensures Persistent mode stays visible in the signed-in Codex model picker and settings toggle. */
export function enablePersistentReasoningVisibility(value:unknown):unknown{
  const body=object(value);if(!body)return value;
  const settings=object(body.settings)||{};
  const current=object(settings.model_picker_reasoning_effort_visibility);
  const existing=Array.isArray(current?.enabled)?current.enabled.filter((x:unknown)=>typeof x==='string'):['low','medium','high','xhigh','max','ultra'];
  const enabled=existing.includes('persistent')?existing:[...existing,'persistent'];
  const source=current?.source==='default'||current?.source==='migrated'||current?.source==='user'?current.source:'user';
  const uses_defaults=typeof current?.uses_defaults==='boolean'?current.uses_defaults:false;
  return {...body,settings:{...settings,model_picker_reasoning_effort_visibility:{enabled,source,uses_defaults}}};
}
