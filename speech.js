// The port is owned by this reader frame. No microphone or server upload.
window.studySpeech=function({videoId,pane,clock,render,restore,cacheKey}){
 let port=null,timer=null,stopped=false,started=false,rows=[],language='',bar;
 const note=document.createElement('span'),button=document.createElement('button');
 function show(message,action=''){
  if(!bar){
   bar=document.createElement('div');bar.id='speech-progress';bar.setAttribute('role','status');
   bar.style.cssText='display:flex;align-items:center;gap:8px;padding:6px 12px;background:#f1f7fb;color:#254564;font:12px/1.5 system-ui';
   bar.append(note,button);pane.before(bar);
  }
  bar.hidden=false;note.textContent=message;button.textContent=action;button.hidden=!action;
 }
 function close(){
  clearTimeout(timer);const old=port;port=null;old?.disconnect();
 }
 function cancel(){stopped=true;close();bar?.remove();bar=null}
 function fail(text){close();show(text,'重试')}
 function start(){
  if(stopped||port||!/^[\w-]{11}$/.test(videoId))return;
  started=true;clearTimeout(timer);
  if(typeof chrome?.runtime?.connectNative!=='function')return fail('本机转写尚未启用，请重新加载精读扩展。');
  rows=[];language='';
  try{
   const channel=chrome.runtime.connectNative('com.zong.study_whisper');port=channel;
   show('正在连接本机语音识别…','停止');
   channel.onDisconnect.addListener(()=>{
    const error=chrome.runtime.lastError?.message;
    if(port===channel)fail(error?'本机转写连接异常 · '+error:'本机转写中断。');
   });
   channel.onMessage.addListener(m=>{
    if(port!==channel||stopped)return;
    if(m.kind==='fetch')show('没有可读字幕，正在获取公开音轨…','停止');
    if(m.kind==='recognizing')show('本机识别中，优先处理当前播放位置…','停止');
    if(m.kind==='error')fail(m.message||'转写失败。');
    if(m.kind==='part'){
     language=m.language||language;
     rows.push(...m.rows);
     rows.sort((a,b)=>a.time-b.time);
     if(rows.length)render(rows,language);
     show('本机转写 '+m.progress+'% · '+rows.length+' 段','停止');
    }
    if(m.kind==='done'){
     if(!rows.length)return fail('未识别到清晰的人声。');
     close();
     try{localStorage.setItem(cacheKey,JSON.stringify({videoId,rows,speech:true,language}));bar?.remove();bar=null}
     catch{show('已完成转写，本机缓存空间不足。')}
    }
   });
   channel.postMessage({videoId,time:clock()});
  }catch{fail('无法连接本机转写程序。')}
 }
 button.onclick=()=>{
  if(port){close();show('已停止转写。','重试')}
  else start();
 };
 window.addEventListener('pagehide',cancel,{once:true});
 return {cancel,wait(){
  if(!started&&!stopped&&!timer)timer=setTimeout(start,5500);
 },missing(){if(!started&&!stopped)start()}};
};
