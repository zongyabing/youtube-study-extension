/* Map local diarization (video seconds) to the original whitespace-token
 * offsets used by YTStudyDialogue.expand. No text or playback clocks change. */
(function(root){
 'use strict';
 const unknown='片段 · 归属未核';
 const known=s=>s==='A'||s==='B';

 // Sweep into disjoint intervals. Concurrent voices are not two successive
 // turns. A second copy of the same interval must not count as extra votes.
 function intervals(turns){
  const events=[],spans=[],active={A:0,B:0,weak:0};
  for(const t of turns){
   if(!known(t?.speaker)||!Number.isFinite(t.start)||!Number.isFinite(t.end)||
      t.start<0||t.end<=t.start)continue;
   const key=t.confidence==null||Number.isFinite(t.confidence)&&t.confidence>.5?t.speaker:'weak';
   events.push({time:t.start,key,d:1},{time:t.end,key,d:-1});
  }
  events.sort((a,b)=>a.time-b.time);
  let start=0;
  for(const {time,key,d} of events){
   if(time>start&&(active.A||active.B||active.weak)){
    const speaker=active.A&&active.B?unknown:active.A?'A':active.B?'B':unknown;
    const prev=spans.at(-1);
    // A short breathing pause between identical labels is not a handoff.
    if(prev?.speaker===speaker&&start-prev.end<=.8)prev.end=time;
    else{
     // A small gap is a pause between turns, not a third one-word card.
     if(prev&&start>prev.end&&start-prev.end<=.48&&known(prev.speaker)&&known(speaker)){
      prev.end=start=(start+prev.end)/2;
     }else if(prev&&start>prev.end&&start-prev.end<2)spans.push({start:prev.end,end:start,speaker:unknown});
     spans.push({start,end:time,speaker});
    }
   }
   active[key]+=d;
   start=time;
  }
  return spans;
 }

 // Reuse the player's validation and interpolation, including multiple
 // caption lines starting on the same second. Only the temporary matching
 // windows spread words that have identical source timestamps.
 function timeline(rows,edits,reviewed){
  const dialogue=root.YTStudyDialogue,words=[];
  const parts=dialogue.expand(rows,edits,'',reviewed);
  for(let p=0;p<parts.length;){
   const part=parts[p],ts=dialogue.tokens(rows[part._row].text),ms=part._ms;
   let limit=p+1;
   while(limit<parts.length&&parts[limit]._row===part._row)limit++;
   const last=parts[limit-1],end=last.time+last._duration;
   const blocked=rows[part._row].speaker||part.lesson||part.nonSpeech||part.untimed;
   const at=i=>i===ts.length?end:ms?ms[i]/1000:part.time+(end-part.time)*i/ts.length;
   for(let i=0;i<ts.length;){
    const begin=at(i);
    let j=i+1;
    while(j<ts.length&&at(j)===begin)j++;
    const step=(at(j)-begin)/(j-i);
    for(let k=i;k<j;k++){
     while(p+1<limit&&parts[p+1]._start<=k)p++;
     const start=begin+step*(k-i),owner=parts[p];
     words.push({text:ts[k],start,end:start+Math.min(step,.7),blocked,
      coarse:!ms||j-i>1,estimated:part._estimated,manual:owner.basis==='user_confirmed'?owner.speaker:null,
      boundary:k===owner._start&&owner._turn,edit:k===owner._start&&owner._boundary});
    }
    i=j;
   }
   p=limit;
  }
  return words;
 }

 function project(words,spans){
  let cursor=0;
  for(const w of words){
   const {start,end}=w;
   if(w.blocked||!(end>start))continue;
   while(cursor&&spans[cursor-1].end>start)cursor--;
   while(cursor<spans.length&&spans[cursor].end<=start)cursor++;
   let a=0,b=0,unclear=0,onsetA,onsetB;
   for(let j=cursor;j<spans.length&&spans[j].start<end;j++){
    const s=spans[j],overlap=Math.min(s.end,end)-Math.max(s.start,start);
    if(s.speaker==='A'){a+=overlap;onsetA=s.start;}
    else if(s.speaker==='B'){b+=overlap;onsetB=s.start;}
    else unclear+=overlap;
   }
   // A tiny edge touching an otherwise uncovered word is not evidence.
   if(a+b+unclear<(end-start)*.3)continue;
   w.voice=unclear>=Math.max(a,b)?unknown:a>=b?'A':'B';
   w.onset=a>=b?onsetA:onsetB;
  }
  // A brief filler right at an uncertain boundary should not appear as a
  // confident separate speaker. Preserve timed and clearly bounded replies.
  for(let i=0;i<words.length;i++){
   const w=words[i],prev=words[i-1],next=words[i+1];
   if(!w.estimated||!known(w.voice)||w.manual||w.end-w.start>.44||
    prev?.voice===w.voice||next?.voice===w.voice||/[.?!。！？]$/.test(w.text))continue;
   if(next?.voice===unknown||prev?.voice===unknown)w.voice=unknown;
  }
  // A coarse caption can be a word or two off. Only move an independently
  // observed handoff to nearby punctuation. Never create or erase a turn.
  for(let i=1;i<words.length;i++){
   const left=words[i-1],right=words[i];
   if(!left.coarse||!right.coarse||!left.voice||!known(right.voice)||
      left.voice===right.voice||right.start-left.end>.5)continue;
   const radius=right.estimated?3:2;
   let best=i,distance=right.estimated ? .92 : .55;
   for(let k=Math.max(1,i-radius);k<=Math.min(i+radius,words.length-1);k++){
    const delta=Math.abs(words[k].start-right.onset);
    if(left.voice===unknown&&k<i)continue;
    if(delta>=distance||!/[.!?。！？]["”’']?$/u.test(words[k-1].text))continue;
    const a=Math.min(i,k),b=Math.max(i,k);
    if(words[a-1].voice!==left.voice||words[b].voice!==right.voice||
       !words.slice(a,b).every(w=>w.coarse&&w.voice===(k<i?left.voice:right.voice)))continue;
    best=k;distance=delta;
   }
   const speaker=best<i?right.voice:left.voice;
   for(let k=Math.min(i,best);k<Math.max(i,best);k++)words[k].voice=speaker;
   i=Math.max(i,best);
  }
 }

 // Model labels are arbitrary within each video. Existing reviewed roles
 // can name the two clusters, but cannot add any acoustic transitions.
 function attachReview(words,reviewed,mapping){
  const heard=[0,0],inferred=[0,0];
  for(let i=0;i<reviewed.length;i++){
   const r=reviewed[i];
   if(!r.speaker)continue;
   // A final anchor without a stop remains in force until the next
   // unmasked source/text boundary in the original player.
   let end=reviewed[i+1]?.at;
   if(end==null){
    end=r.at+1;
    while(end<words.length&&!words[end].boundary&&!words[end].blocked)end++;
   }
   for(let k=r.at;k<end;k++){
    const w=words[k];
    w.review=r;
    if(!known(r.speaker)||!known(w.voice))continue;
    const counts=r.basis==='text_inference'?inferred:heard;
    counts[w.voice===r.speaker?0:1]+=w.end-w.start;
   }
  }
  const [agree,reverse]=heard[0]+heard[1]>.5?heard:inferred;
  // Once roles are mapped, a noisy packet or one short reply cannot reverse
  // every A/B badge. Only a sustained, human-reviewed contradiction can.
  const flip=reverse>agree*1.5&&reverse>.5;
  if(mapping.flip===undefined&&Math.abs(agree-reverse)>.55)mapping.flip=flip;
  if(!mapping.locked&&heard[0]+heard[1]>=5&&Math.max(...heard)>Math.min(...heard)*2.5){
   mapping.flip=heard[1]>heard[0];
   mapping.locked=true;
  }
  if(mapping.flip??flip){
   for(const w of words)if(known(w.voice))w.voice=w.voice==='A'?'B':'A';
  }
 }

 function align(rows,turns,reviewed=[],edits={},mapping={}){
  if(!Array.isArray(turns)||!turns.length||!rows.length)return reviewed;
  const spans=intervals(turns);
  if(!spans.length)return reviewed;
  const words=timeline(rows,edits,reviewed);
  project(words,spans);
  if(!words.some(w=>w.voice))return reviewed;
  if(reviewed.every((r,i)=>Number.isInteger(r?.at)&&r.at>=0&&
   r.at<=(r.speaker?words.length-1:words.length)&&(!i||r.at>reviewed[i-1].at))){
   attachReview(words,reviewed,mapping);
  }
  const result=[];
  let current=null,manual=null,priorVoice=null;
  for(let at=0;at<words.length;at++){
   const w=words[at];
   if(w.edit){manual=w.manual;priorVoice=null;}
   if(w.blocked||(!w.manual&&!w.voice)||(known(w.voice)&&priorVoice&&priorVoice!==w.voice))manual=null;
   if(known(w.voice))priorVoice=w.voice;
   let label=w.review;
   if(w.voice&&(!label||label.basis==='text_inference')){
    label={speaker:w.voice,basis:known(w.voice)?'audio':'audio_uncertain'};
   }
   if(manual)label={speaker:manual,basis:'user_confirmed'};
   if(w.blocked)label=null;
   if(label?.speaker===current?.speaker&&label?.basis===current?.basis)continue;
   result.push(label?{at,speaker:label.speaker,basis:label.basis}:{at});
   current=label;
  }
  // A speakerless stop restores ordinary inference outside captured audio.
  if(current)result.push({at:words.length});
  return result;
 }
 // Reproject the existing word objects without reconstructing the text.
 function labelReading(list,turns){
  for(const w of list){w.voice=null;w.onset=undefined;}
  if(turns.length)project(list,intervals(turns));
 }
 root.YTStudyVoice={align,labelReading};
})(typeof window==='object'?window:globalThis);

/* Accumulate only the covered intervals. Replays replace old labels for that range.
 * Raw audio and voice vectors are never sent to this frame. */
(function(root){
 function replaceRange(old,start,end,turns){
  const result=[];
  for(const t of old){
   if(t.end<=start||t.start>=end){result.push(t);continue;}
   if(t.start<start)result.push({...t,end:start});
   if(t.end>end)result.push({...t,start:end});
  }
  for(const t of turns){
   if(!t||!['A','B'].includes(t.speaker)||!Number.isFinite(t.start)||
    !Number.isFinite(t.end)||!Number.isFinite(t.confidence)||t.end<=t.start||
    t.start<start-.01||t.end>end+.01)continue;
   result.push(t);
  }
  return result.sort((a,b)=>a.start-b.start);
 }
 root.YTStudyVoice.replaceRange=replaceRange;
 root.YTStudyVoice.create=function({command,render,canRender}){
  const state=document.createElement('button');
  state.type='button';state.id='voice-status';state.hidden=true;
  const title='本机分析视频原声，约每 3 秒更新一次。只处理播放过的部分，未分析的位置按字幕暂分。点击关闭。';
  const clock=document.getElementById('play-clock');
  clock.before(state);
  let enabled=true,eligible=false,active=false,error=false,mapping={},turns=[],timer=0,dirty=false,watch=0;
  try{enabled=localStorage.getItem('study-audio-turns')!=='off';}catch{}
  function show(label,tip=title){
   if(state.textContent!==label)state.textContent=label;
   state.title=tip;
   state.setAttribute('aria-pressed',String(enabled&&!error));
   state.classList.toggle('voice-warning',error);
  }
  function schedule(){
   dirty=true;
   if(timer)return;
   const run=()=>{
    timer=0;
    if(!dirty)return;
    if(!canRender()){timer=setTimeout(run,500);return;}
    dirty=false;render();
   };
   timer=setTimeout(run,80);
  }
  function stop(){
   clearTimeout(watch);
   if(active)command('voice-stop');
   active=false;
  }
  function fail(text){
   stop();error=true;schedule();show('原声不可用 · 重试',text+' 尚未识别的部分按字幕暂分。');
  }
  function start(){
   if(!eligible||!enabled||active||error)return;
   active=true;
   show('连接原声…');
   command('voice-start');
   watch=setTimeout(()=>fail('请刷新 YouTube 后重试。'),20000);
  }
  state.onclick=()=>{
   if(error){error=false;mapping={};turns=[];schedule();start();return;}
   enabled=!enabled;
   try{localStorage.setItem('study-audio-turns',enabled?'on':'off');}catch{}
   if(enabled){start();schedule();}
   else{stop();mapping={};turns=[];schedule();show('原声已关','点击开启本机原声分人');}
  };
  window.addEventListener('pagehide',()=>{stop();clearTimeout(timer);});
  return {
   setEligible(on){
    if(on===eligible)return;
    eligible=on;state.hidden=!on;
    if(!on){stop();error=false;mapping={};turns=[];dirty=false;return;}
    if(enabled)start();else show('原声已关','点击开启本机原声分人');
   },
   get listening(){return active&&enabled&&!error;},
   get turns(){return turns;},
   get mapping(){return mapping;},
   playback(m){
    if(!active||turns.length||m.ad||watch)return;
    const label=m.paused?'原声 · 待播放':'原声 · 听辨中';
    if(state.textContent!==label)show(label);
   },
   handle(m){
    if(!active)return;
    if(m.type==='voice-error'){fail(m.text||'暂时读不到视频声音。');return;}
    if(m.type==='voice-ready'){
     clearTimeout(watch);watch=0;
     show('原声 · 待播放');
     return;
    }
    if(m.type!=='voice-result'||!Array.isArray(m.turns)||!Number.isFinite(m.start)||
     !Number.isFinite(m.end)||m.start<0||m.start>=m.end)return;
    const before=turns.length;
    turns=replaceRange(turns,m.start,m.end,m.turns);
    const labels=new Set(turns.filter(t=>t.confidence>.5).map(t=>t.speaker));
    show(labels.size===2?'原声 · A / B':labels.size?'原声 · 单人':'原声 · 听辨中');
    if(m.turns.length||before!==turns.length)schedule();
   }
  };
 };
})(typeof window==='object'?window:globalThis);

/* Phrase boundaries use the caller's original word indices. No transcript text is rewritten. */
(() => {
  'use strict';
  const words = s => new Set(s.split(/\s+/));
  const subject = words("i we you he she they it it's that's there's you're we're i'm he'd she's he's they're i've you've we've i'd i'll you'll we'll they'll he'll she'll everybody everyone nobody somebody someone people");
  const hanging = words("i he she we they i'm you're we're he's she's it's there's that's they're i've you've we've i'd you'd he'll she'll you'll we'll they'll i'll he'd she'd not never neither each either");
  const linker = words("and but or yet so nor");
  const subord = words("when whenever while before after once if unless although though because whereas until since whether wherever provided assuming");
  const relative = words("who whom whose which where that what why how whatever whoever whichever");
  const prep = words("to at with from by of for about on in into onto between against through as under like than without out above below over toward towards beyond around despite outside across amongst among alongside throughout");
  const det = words("a an the some any each every another other this these those my your his her our its their whose both more most much many such very really quite too almost all every no several");
  const aux = words("am is are was were be being been do did does can could should would will shall may might must have has had not never don't didn't doesn't isn't aren't wasn't weren't can't won't couldn't wouldn't shouldn't haven't hasn't hadn't cannot ain't gotta gonna wanna just even still also only already always really actually literally basically probably quite rather instead perhaps necessarily");
  const verbal = words("think know mean said tell say says want wish feel see believe realize understand remember wonder find found get gets getting go goes going make makes made need needs takes take have trying try start started keep become allow seem look agree suppose");
  const adverb = words("however therefore nevertheless otherwise actually eventually finally meanwhile instead then secondly consequently ultimately anyway basically perhaps sometimes unfortunately fortunately");
  const filler = words("uh um ah eh well yeah right okay ok sorry please hey oh oof so like anyway sure yes no");
  const discourse = words("and but so well like um uh oh right okay yeah yes sorry");
  const digits = s => /^[$€£¥+\-]?[\d.,]+(?:st|nd|rd|th|%|k|m|b)?$/i.test(s);
  const scale = words("hundred thousand million billion trillion percent dollars pounds euros years months weeks minutes seconds hours days times");
  const nonterminal = /^(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|gen|rev|fig|e\.g|i\.e)\.$/i;
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  const closed = /[”’"'»）)\]}]+$/u;
  const terminal = /(?:[.!?。！？…؟۔।॥።။៕។]|\.\.\.)$/u;
  const comma = /[,，、،]$/u;
  const pause = /[;؛:；：—–]$/u;
  const onlyPunctuation = /^[.,!?;:%。，、；：！？…،؟؛۔।॥።။៕។”’»）)\]}]+$/u;
  const normalize = w => w.toLowerCase().replace(/[’‘]/g,"'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,'');
  // Fixed expressions and multiword conjunctions take precedence over connective words inside them.
  const lexicon = new Map();
  for (const phrase of [
    'as long as','as far as','as much as','as soon as','as well as','as if','as though','as opposed to','as a result',
    'in case','in order to','in fact','in terms of','in front of','in the middle of','in other words','in spite of',
    'on the other hand','at the same time','at the end of the day','on the one hand','in the first place','in the long run',
    'so that','even if','even though','only if','rather than','other than','more than','less than','instead of',
    'because of','out of','due to','up to','prior to','thanks to','according to','in addition to','along with',
    'for example','for instance','for a while','a lot of','a couple of','a bit of','a little bit','a bunch of',
    'kind of','sort of','one of','some of','all of','many of','most of','part of','a number of','not only',
    'each other','one another','no longer','after all','of course','all right','right now','right away','at least',
    'you know','i mean','i think','i guess','going to','supposed to','able to','have to','has to','had to','used to',
    'want to','need to','trying to','go to','would like to','would rather','be able to','make sure','find out',
    'figure out','give up','end up','turn out','turns out','start over','set up','go through','get rid of','get out of',
    'look at','looks like','look like','seems like','make sense','take care of','focus on','look forward to',
    'come up with','let go of','pick up','pay attention to','deal with','work out','keep up with','come from',
    'take advantage of','get used to','think about','talk about','talking about','come down to','as good as','not yet','not even','no matter',
    'cut to the chase','not just','not at all','no one','more and more','less and less','on your own','in this world',
    'for the first time','in the moment','when it comes to','get out of the way','make a difference','stay away from',
    'by the way','a long time ago','all the time','too much','the reason why','so much so','the fact that',
    'over and over','again and again','at a time','little by little','as a matter of fact','for the sake of',
    'on the way','most of the time','on a daily basis','at the expense of','one of the things','for the most part'
  ]) {
    const parts=phrase.split(' ');
    if (!lexicon.has(parts[0])) lexicon.set(parts[0],[]);
    lexicon.get(parts[0]).push(parts);
  }

  const originalLexicon=new Map([...lexicon].map(([key,list])=>[key,list.slice()]));
  // Surface forms are matched locally, without sending captions to a service.
  // Protect the whole expression, including particles and required prepositions.
  const expressions = [
    'wipe off','throw the towel in','throw in the towel','stay true to','do business with','thank you so much','nothing but',
    'hang out with','stick to','sign up for','stay in touch with','in touch with','hold on to','catch up with',
    'go on','move on','go for a walk','check in','check out','check on','keep going','let go of','give it a try',
    'come true','come to mind','make sure','make sense','make a difference','take care of','take advantage of',
    'make progress','make friends with','make room for','make time for','get in the way of','get out of','get through',
    'take a break','take a step back','take a deep breath','take action','take a chance','take time off',
    'want to','would like to','need to','try to','try not to','have to','used to','start to','begin to','decide to',
    'choose to','plan to','hope to','seem to','allow me to','teach me how to','in front of','be close to',
    'a bottle of','a loaf of','a piece of','a pair of','a series of','plenty of','a range of','a variety of',
    'go ahead and','on a daily basis','all of a sudden','first of all','as a result of','in spite of','in the world',
    'most of the time','for the first time','to some extent','for a long time','in the future','in the past',
    'on the other hand','to tell you the truth','in the sense that','it turns out that','the point is',
    'the fact that','one of the reasons','as much as','up to','next to','close to','by the way','have a good time',
    'add value to','add value','get serious about','get rid of','get used to','get along with','get away with',
    'get in touch with','get back to','get back on track','get to know','get a job','get started','get better at',
    'take responsibility for','take part in','take into account','take a look at','take the time to',
    'take a chance','take place','take off','make up for','make a living','make a decision','make sense of',
    'make the most of','make money','make it possible','make up your mind','keep up with','keep in mind','keep track of',
    'look forward to','look up to','look after','look for','look into','look out for','look back on','look up',
    'look at','pay attention to','pay off','put up with','put off','put together','set up','set out to',
    'bring up','bring back','turn out','turn into','go through','go about','go back to','go out of',
    'give up','give back','give rise to','grow up','show up','follow up on','fall in love with',
    'come up with','come across','come down to','come back to','come from','come true','come to terms with',
    'run out of','run into','run a business','work out','work on','work hard','work very hard','work for',
    'start out','start over','find out','figure out','point out','pick up','break down','break into',
    'carry out','carry on','depend on','rely on','deal with','care about','talk about','think about','think of',
    'focus on','listen to','believe in','invest in','lead to','result in','apply for','wait for','ask for',
    'be responsible for','be interested in','be able to','be aware of','be proud of','be afraid of',
    'be different from','be good at','be willing to','be supposed to','be worried about','be based on',
    'be used to','be ready to','become financially free','become a millionaire','learn how to',
    'a great deal of','in addition to','in the first place','as soon as possible','as a matter of fact',
    'at the same time','in the meantime','in the beginning','for the rest of','on behalf of','in order to',
    'in other words','in the long term','by the time','on top of','at some point','once in a while',
    'from time to time','sooner or later','day by day','step by step','day in and day out','for example',
    'for instance','in my opinion','to be honest','the way that','when it comes to','at the end of the day',
    'a day in your life','even though','as well as','as long as','real estate','financial advice','financial freedom',
    'other people','very hard','right now','in a single year','in excess of','one another','each other'
  ];
  const variants={
   want:'wants wanted wanting',need:'needs needed needing',try:'tries tried trying',decide:'decides decided deciding',
   begin:'begins began begun beginning',choose:'chooses chose chosen choosing',have:'has had having',
   hope:'hopes hoped hoping',plan:'plans planned planning',seem:'seems seemed seeming',hang:'hangs hung hanging',
   stick:'sticks stuck sticking',hold:'holds held holding',catch:'catches caught catching',move:'moves moved moving',
   add:'adds added adding',get:'gets got gotten getting',take:'takes took taken taking',make:'makes made making',
   keep:'keeps kept keeping',look:'looks looked looking',pay:'pays paid paying',put:'puts putting',set:'sets setting',
   bring:'brings brought bringing',turn:'turns turned turning',go:'goes went gone going',give:'gives gave given giving',
   grow:'grows grew grown growing',come:'comes came coming',run:'runs ran running',work:'works worked working',
   find:'finds found finding',figure:'figures figured figuring',break:'breaks broke broken breaking',
   carry:'carries carried carrying',think:'thinks thought thinking',deal:'deals dealt dealing',become:'becomes became becoming',
   be:"am is are was were been being i'm you're he's she's it's we're they're",learn:'learns learned learning'
  };
  for(const phrase of expressions){
   const [first,...tail]=phrase.split(' ');
   const forms=variants[first]||(/^(show|follow|start|point|pick|depend|talk|focus|listen|invest|wait|ask|result)$/.test(first)
     ?first+'s '+first+'ed '+first+'ing':'');
   for(const head of [first,...forms.split(' ').filter(Boolean)]){
    if(!lexicon.has(head))lexicon.set(head,[]);
    lexicon.get(head).push([head,...tail]);
   }
  }
  const pivot=words("i you he she we they it i'm you're he's she's it's we're they're i've i'd i'll that's there's");
  const attributive=words('other own first last next same new different best worst wealthy rich young successful good great big little main important financial personal biggest most more better very really small long hard top single');
  function protectObjects(w,bare,protect){
    for(let i=0;i<w.length;i++){
      // "one of my closest friends", "a lot of other people" and similar noun phrases.
      let j=i;
      if(w[i]==='a'&&/^(?:lot|couple|number|bit)$/.test(w[i+1]))j++;
      if(!/^(?:one|some|many|most|each|both|all|lot|couple|number|bit|part|none|any|few|half|rest|several)$/.test(w[j])||w[j+1]!=='of')continue;
      j+=2;
      while(j<w.length-1&&(det.has(w[j])||attributive.has(w[j])||/^(?:closest|oldest|favorite|largest|greatest)$/.test(w[j])))j++;
      if(j<w.length&&!bare.slice(i,j).some(t=>/[.!?,;:]$/.test(t)))protect(i,j+1);
    }
    // Separable phrasal verbs, e.g. "figure it out" and "pick them up".
    for(let i=0;i+2<w.length;i++){
      if(!/^(?:it|him|her|them|this|that|me|us|you)$/.test(w[i+1])||/[.!?,;:]$/.test(bare[i]))continue;
      if(lexicon.get(w[i])?.some(p=>p.length===2&&p[1]===w[i+2]&&/^(?:up|out|off|back|down|over|on)$/.test(p[1])))protect(i,i+3);
    }
  }
  function clauseEdges(w,bare,edge,starts){
    for(let i=1;i<w.length;i++){
      if(!Number.isFinite(edge[i])||/[,;:—]$/.test(bare[i-1]))continue;
      const a=w[i-1],b=w[i],c=w[i+1],d=w[i+2];
      if(attributive.has(a)&&!linker.has(b)&&!prep.has(b)&&!subord.has(b)&&!relative.has(b)&&!pivot.has(b)&&!aux.has(b))edge[i]=-Infinity;
      else if(linker.has(b)&&(pivot.has(c)||relative.has(c)||subord.has(c)||starts.has(i+1)||/^(?:then|really|just|always|also|actually)$/.test(c)))edge[i]=9;
      else if(starts.has(i)&&(!linker.has(a)&&!prep.has(a))&&/^(?:for|when|at|in|on|as|to|even|by|from|instead|because)$/.test(b))edge[i]=7.7;
      else if((relative.has(b)||subord.has(b))&&(pivot.has(c)||aux.has(c)||det.has(c)))edge[i]=8;
      else if(pivot.has(b)&&!verbal.has(a)&&!relative.has(a)&&!subord.has(a)&&!linker.has(a)&&
             (aux.has(c)||verbal.has(c)||b.includes("'")||/^(?:just|never|always|sometimes|usually|often|probably|really|actually)$/.test(c)))edge[i]=7.4;
      else if(b==='to'&&/^(?:see|find|make|get|learn|become|help|understand|build|start|create|try|keep|do|go)$/.test(c)&&!verbal.has(a))
        edge[i]=relative.has(d)?10:6.2;
      else if(prep.has(b)&&/^(?:value|serious|working|job|responsibility|good|time|need|different|close|ready|money|way)$/.test(a))edge[i]=-Infinity;
      else if(b==='of'||b==='than'||a==='you'&&verbal.has(b))edge[i]=-Infinity;
      else if(starts.has(i)&&!pivot.has(a)&&edge[i]<0)edge[i]=1;
    }
  }

  function split(input, protectedRanges=[],english=true) {
    const n=input.length;
    if (!n) return [];
    const raw=input.map(String), w=raw.map(normalize), bare=raw.map(t=>t.replace(closed,''));
    const blocked=new Int32Array(n+2), edge=new Float64Array(n+1), result=[];
    const length=new Uint32Array(n+1);
    const protect=(a,b) => {
      if (Number.isInteger(a) && Number.isInteger(b) && a>=0 && b<=n && b>a+1) {
        blocked[a+1]++; blocked[b]--;
      }
    };
    const starts=new Set();
    if(english)protectObjects(w,bare,protect);
    for (const range of protectedRanges) if (Array.isArray(range)) protect(range[0],range[1]);
    for (let i=0;i<n;i++) {
      length[i+1]=length[i]+raw[i].length+1;
      const patterns=(english?lexicon:originalLexicon).get(w[i]);
      if (patterns) for (const p of patterns) {
        if (p.every((token,j)=>token===w[i+j] && (!j || !/[.,!?:;，。！？—]$/.test(bare[i+j-1])))){protect(i,i+p.length);starts.add(i);}
      }
    }
    let depth=0;
    for (let i=1;i<n;i++) {
      depth+=blocked[i];
      const a=w[i-1], b=w[i], c=w[i+1], prev=bare[i-1], next=raw[i];
      if (depth>0 || onlyPunctuation.test(next) || /^[“‘«（(\[{]+$/u.test(raw[i-1])) {
        edge[i]=-Infinity;
        continue;
      }
      const abbreviation=nonterminal.test(prev) || (/^[A-Z]\.$/.test(prev) && /^[A-Z]/.test(next)) ||
        (/^no\.$/i.test(prev) && /^\d/.test(next)) ||
        (/^(?:[a-z]\.){2,}$/i.test(prev) && !/^(?:The|It|I|You|He|She|They|We|And|But|So)\b/.test(next));
      if (terminal.test(prev) && !abbreviation) {edge[i]=Infinity;continue;}
      if (abbreviation || (/^\d+[.:]$/.test(prev) && /^\d/.test(next))) {edge[i]=-Infinity;continue;}
      const leftComma=comma.test(prev);
      if (pause.test(prev) || /^[(（“‘«]/u.test(next)) {edge[i]=8;continue;}
      if (leftComma) {
        // A tag question or a one-word filler usually belongs to the preceding phrase.
        const tag=(filler.has(b) && (terminal.test(bare[i]) || comma.test(bare[i]))) ||
          (b==='you' && c==='know' && comma.test(bare[i+1]));
        edge[i]=tag ? -2 : (linker.has(b)||subord.has(b)||relative.has(b)||subject.has(b)) ? 9 : 7;
        continue;
      }
      if (digits(prev) && (digits(next) || scale.has(b)) || /^[$£€¥#]$/.test(prev) ||
          (/^\p{Lu}/u.test(prev) && /^\p{Lu}/u.test(next) && !subject.has(b))) {
        edge[i]=-Infinity;continue;
      }
      if(english){
        // An introductory clause can end in a linking verb before direct advice.
        if((a==='is'||a==='was')&&/^(?:say|said|advice|point|answer|thing|problem|question|secret|truth|reason|recommendation|idea)$/.test(w[i-2])){
          edge[i]=10;continue;
        }
        if(linker.has(b)&&/^(?:around|through|about|up|with|on|for|to|in|out|over|by|off)$/.test(a)&&
           (pivot.has(c)||starts.has(i+1)||subord.has(c))){edge[i]=9;continue;}
        if(pivot.has(b)&&/^(?:told|asked|came|saw|thought|went|decided|started|learned|heard|bought|felt|wanted|knew|met|remembered|tried|found|took|made|brought)$/.test(c)&&
           !relative.has(a)&&!linker.has(a)&&!subord.has(a)&&!prep.has(a)&&!aux.has(a)&&!verbal.has(a)){edge[i]=7.5;continue;}
      }
      if (linker.has(a) || hanging.has(a) || subord.has(a) || relative.has(a) ||
          (aux.has(a) && !subord.has(b) && !relative.has(b)) ||
          (prep.has(a) && a!=='out') || det.has(a) && !relative.has(b) || /n't$/.test(a)) {
        edge[i]=-Infinity;continue;
      }
      if (linker.has(b)) {
        edge[i]=(subject.has(c)||subord.has(c)||relative.has(c)||b==='but'||c==='then'||c==='rather'||c==='at'||c==='in') ? 8 : 4;
      } else if (subord.has(b)) edge[i]=(aux.has(a) || verbal.has(a)) ? 4 : (b==='because'||b==='unless'||b==='although'||b==='whereas'||subject.has(c)) ? 7.5 : 5;
      else if (relative.has(b)) edge[i]=(b==='that'&&!subject.has(c)&&!aux.has(c)&&!verbal.has(c)) ? 1 : verbal.has(a) ? 3 : 5;
      else if (adverb.has(b)) edge[i]=4;
      else if (subject.has(b)) edge[i]=verbal.has(a) ? -2 : (aux.has(c)||verbal.has(c)||b.includes("'")) ? 5 : 2;
      else if (prep.has(b)) edge[i]=(b==='of'||b==='than'||verbal.has(a)||b==='as'&&w[i-2]==='as') ? -2 : 3;
      else if (aux.has(b)) edge[i]=subject.has(a) ? -5 : 1;
      else if (/^(?:que|cuando|porque|aunque|pero|mientras|cuando|mais|quand|lorsque|parce|pourtant|aber|wenn|weil|oder|dass)$/.test(b) ||
               /^(?:但是|因为|所以|如果|然后|而且|然而|虽然|可是|不过|つまり|だから|そして)/u.test(b)) edge[i]=6;
      else if (cjk.test(next)) edge[i]=0;
      else edge[i]=discourse.has(a) ? -7 : -3;
    }

    if(english)clauseEdges(w,bare,edge,starts);
    // Choose a coherent partition for an entire sentence. The extra cost of
    // long groups is gradual, so a protected expression is never truncated.
    function partition(start,end) {
      const candidates=[start];
      for(let k=start+1;k<end;k++) if(edge[k]!==-Infinity)candidates.push(k);
      candidates.push(end);
      const costs=new Float64Array(candidates.length), back=new Uint32Array(candidates.length);
      for (let j=1;j<candidates.length;j++) {
        const b=candidates[j]; let best=Infinity;
        for (let k=j-1;k>=0;k--) {
          const a=candidates[k], count=b-a, chars=length[b]-length[a]-1;
          if (count>36 && k<j-1) break;
          let cost=costs[k]+(k ? 5.9-edge[a] : 0);
          if (count===1 && !cjk.test(raw[a])) cost+=9;
          else if (count===2) cost+=discourse.has(w[a])?3:1.5;
          else if (count===3) cost+=.45;
          if (count<4 && (w[a]==='you' && w[a+1]==='know' || w[a]==='i' && w[a+1]==='mean')) cost+=3;
          if (count<4 && a!==start && (linker.has(w[a])||subord.has(w[a]))) cost+=1.5;
          if(english){
            if(count>7)cost+=.34*(count-7)**2;
            if(count>=3&&count<=7)cost-=.45;
          }else if(count>10)cost+=.18*(count-10)**2;
          if (chars>64) cost+=.0015*(chars-64)**2;
          if (cost<best) {best=cost;back[j]=k;}
        }
        costs[j]=best;
      }
      const reversed=[];
      for (let j=candidates.length-1;j>0;j=back[j]) reversed.push([candidates[back[j]],candidates[j]]);
      for (let i=reversed.length-1;i>=0;--i) result.push(reversed[i]);
    }
    let start=0;
    for(let i=1;i<=n;i++) if(i===n || edge[i]===Infinity) {partition(start,i);start=i;}
    return result;
  }
  // Each base-36 digit is a phrase length, | ends a reading card. Apply only
  // to the matching, unmodified transcript, regardless of caption line breaks.
  const reviewedLengths='88|4|3|2|56|35|28|654|1|3|5|1|1|1|56|a|3479|4|6855|1|8|44734a686|88|444438|2|384|985a|95|66|46559676|366336e944|44669745|98|1|5a|733|77|536ab|5435883|56465|79|87345|5668|5739|3554a|88|478|6|2665468|653664|38473|5476|43456|48633|67|434454|763523|47|8|444|44|35|3|1|a|a635|638|25533|88|668|457|93|6475454|45|1557676|8496|2323344352|583|57446|1|7|1|36644|57|467638|647395|8755|5493653673|7|3|28|1|6|64|5|1|9|5|93748|296|98|5|2|76555444|55467|3b373377|8797|645745483|58454|a467|3655|6634637764|45663|736483|55446|386445636|677|5558359|854|647376|46463568|46535678|655936|5574358|6549474|5457465545|635568|4569|28|4|5|1|9|5748786|333554364|6874587|96a85558|88|8646639|46a3554553|3787954|58846|54|2|a48|95563495|5737|28|3|a|2|56|764|5|1|845|2|56|a545|4|865397|664366|438|6735263|7362645|654453|934356|973573465|77464554565|88647|66456334|737837|3479|6286454|373359|34445426554|63593633|57264874|8486355|';
  function review(videoId,tokens){
    if(videoId!=='ZHFNlM0xG4U'||tokens.length!==3837)return null;
    let h=2166136261;
    for(const c of tokens.map(s=>s.toLowerCase().replace(/[^a-z0-9]/g,'')).join(' '))h=Math.imul(h^c.charCodeAt(0),16777619);
    if((h>>>0)!==1341068593)return null;
    const cuts=new Set(),pages=new Set();let i=0;
    for(const c of reviewedLengths){
      if(c==='|')pages.add(i);
      else{ i+=parseInt(c,36);cuts.add(i); }
    }
    return i===tokens.length?{cuts,pages,offset:0}:null;
  }
  function reviewedRanges(plan,size,locked){
    const result=[],skip=new Set();
    for(const [a,b] of locked)for(let i=a+1;i<b;i++)skip.add(i);
    let from=0;
    for(let i=1;i<=size;i++){
      const next=plan.offset+i;
      if(i===size||plan.cuts.has(next)&&!skip.has(i)){
        result.push([from,i,plan.pages.has(next)]);from=i;
      }
    }
    plan.offset+=size;
    return result;
  }
  // Group complete chunks into reading cards. Prefer sentences, then
  // transitions. A long protected phrase can always stay on its own.
  function cards(tokens,ranges,reviewed){
    const breaks=new Set();
    if(reviewed){
      ranges.forEach((r,i)=>{if(r[2]&&i+1<ranges.length)breaks.add(i+1);});
      return breaks;
    }
    // Narration needs longer paragraphs than a short exchange. This pass
    // only sees one turn at a time and never joins two different voices.
    if(tokens.length<=92)return breaks;
    const count=ranges.length,cost=new Float64Array(count+1),back=new Uint32Array(count+1);
    for(let j=1;j<=count;j++){
      cost[j]=Infinity;
      for(let k=j-1;k>=0;k--){
        const left=ranges[k][0],end=ranges[j-1][1],n=end-left;
        if(n>104&&k<j-1)break;
        const next=normalize(tokens[end]||''),prev=tokens[end-1].replace(closed,'');
        const transition=/[.!?;:。！？]$/.test(prev)?0:/[,]$/.test(prev)||linker.has(next)||pivot.has(next)||subord.has(next)?3:7;
        const score=cost[k]+5+((n-70)/20)**2+(j===count?0:transition)+(n<24?10:0);
        if(score<cost[j]){cost[j]=score;back[j]=k;}
      }
    }
    for(let i=back[count];i>0;i=back[i])breaks.add(i);
    return breaks;
  }
  globalThis.YTStudyChunks={split,review,reviewedRanges,cards};
})();


(()=>{
 const recordings={"ostentatious": {"audio": "audio/eudic/ostentatious-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/ostentatious", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌɒsten'teɪʃəs/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/ostentatious; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "da64704c1f892e5b01b8acb7fd94fe53a2f6dbd23079af58f0c6e727ab1a5aef", "bytes": 8108, "duration": 1.3100000000000023, "listening_verified": false}, "janitor": {"audio": "audio/eudic/janitor-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNamFuaXRvcg%3D%3D", "source": "https://dict.eudic.net/dicts/en/janitor", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'dʒænɪtə(r)/", "bytes": 6040, "sha256": "9b8797251eea1a537e16bf9a416987fad3608bce78c43d9059e7f9ffdfab91f4", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "behavior": {"audio": "audio/eudic/behavior-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYmVoYXZpb3I%3D", "source": "https://dict.eudic.net/dicts/en/behavior", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/bɪˈheɪvjə(r)/", "bytes": 6458, "sha256": "0f4149f36993b0752bb146af0931ae236a95dc143e72a5da78d4db4ea0179c26", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "aspirations": {"audio": "https://upload.wikimedia.org/wikipedia/commons/2/21/LL-Q1860_%28eng%29-Wodencafe-aspirations.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Wodencafe-aspirations.wav", "artist": "Speaker: Wodencafe\nRecorder: Wodencafe", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/aspirations", "recording_kind": "dictionary_recording"}, "exponentially": {"audio": "https://upload.wikimedia.org/wikipedia/commons/4/41/LL-Q1860_%28eng%29-Flame%2C_not_lame-exponentially.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Flame%2C_not_lame-exponentially.wav", "artist": "Speaker: Flame, not lame\nRecorder: Flame, not lame", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/exponentially", "recording_kind": "dictionary_recording"}, "sophisticated": {"audio": "audio/eudic/sophisticated-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/sophisticated", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/sə'fɪstɪkeɪtɪd/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/sophisticated; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "41a14dcee2e4e036f80c5fb4ad5d50daded71eb01d2ddf0fb289f0168732fee8", "bytes": 8072, "duration": 1.1999999999999886, "listening_verified": false}, "touch on": {"audio": "https://upload.wikimedia.org/wikipedia/commons/8/8a/En-au-touch_on.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-touch_on.ogg", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "dictionary": "https://en.wiktionary.org/wiki/touch%20on", "accent": "other English accent", "artist": "Commander Keane", "description": "Pronunciation in English of \"touch on\". Male, Australian accent."}, "superpower": {"audio": "audio/eudic/superpower-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/superpower", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'suːpəpaʊə(r)/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/superpower; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "45e817ee2aae8d74b2adeec4ecc1e44a0d33e5583b00084400517a38e13d6d52", "bytes": 6992, "duration": 1.0600000000000023, "listening_verified": false}, "dignified": {"audio": "audio/eudic/dignified-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZGlnbmlmaWVk", "source": "https://dict.eudic.net/dicts/en/dignified", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'dɪɡnɪfaɪd/", "bytes": 8339, "sha256": "3edcfaeb75ced304c8d3df76d4f10a1cb976b8bf222223eee57324e645c44f34", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "extraordinary": {"audio": "audio/eudic/extraordinary-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZXh0cmFvcmRpbmFyeQ%3D%3D", "source": "https://dict.eudic.net/dicts/en/extraordinary", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪk'strɔːdnri/", "bytes": 7921, "sha256": "51c42b9e10f0598a235e4ce07ac86e5aaa7f6f5df9245c7e127b6de23398b23c", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "heirs": {"audio": "https://upload.wikimedia.org/wikipedia/commons/e/e9/En-us-heirs.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-heirs.ogg", "license": {"name": "CC BY-SA 3.0", "url": "http://creativecommons.org/licenses/by-sa/3.0/"}, "dictionary": "https://en.wiktionary.org/wiki/heirs", "accent": "US", "artist": "Neskaya", "description": "Audio pronunciation of the term 'heirs' in United States English."}, "stagnation": {"audio": "audio/eudic/stagnation-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/stagnation", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/stæɡ'neɪʃn/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/stagnation; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "9fa4a32b7c465bdcc39c579c1862d493768da820fc752414dbaa2619c8c7b20d", "bytes": 7640, "duration": 1.1899999999999977, "listening_verified": false}, "empathize": {"audio": "audio/eudic/empathize-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZW1wYXRoaXpl", "source": "https://dict.eudic.net/dicts/en/empathize", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'empəθaɪz/", "bytes": 8966, "sha256": "a9cc9627b96815abdbbde6808872c1fe4a8f121a31a8555d57adbb0de4346475", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "philosophy": {"audio": "audio/eudic/philosophy-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/philosophy", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/fə'lɒsəfi/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/philosophy; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "0f3a818304b5045c83f092bbfa343a54f215ab549892b71eb7503fc1396489f4", "bytes": 5876, "duration": 0.980000000000004, "listening_verified": false}, "filthy rich": {"audio": "https://upload.wikimedia.org/wikipedia/commons/a/ae/En-au-filthy_rich.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-filthy_rich.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"filthy rich\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/filthy%20rich", "recording_kind": "dictionary_recording"}, "regardless of": {"audio": "https://upload.wikimedia.org/wikipedia/commons/1/19/LL-Q1860_%28eng%29-Vealhurl-regardless_of.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-regardless_of.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/regardless%20of", "recording_kind": "dictionary_recording"}, "generations": {"audio": "https://upload.wikimedia.org/wikipedia/commons/8/89/En-us-generations.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-generations.ogg", "license": {"name": "CC BY-SA 3.0", "url": "http://creativecommons.org/licenses/by-sa/3.0/"}, "dictionary": "https://en.wiktionary.org/wiki/generations", "accent": "US", "artist": "Dvortygirl", "description": "Audio pronunciation of the term 'generations' in United States English."}, "unfathomable": {"audio": "audio/eudic/unfathomable-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/unfathomable", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ʌn'fæðəməbl/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/unfathomable; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "15abe465b9523f5f5af030cf6f513f2dab565092c84b0d94f61a12cdfdd9ad9c", "bytes": 7316, "duration": 1.200000000000017, "listening_verified": false}, "predictable": {"audio": "audio/eudic/predictable-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/predictable", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/prɪ'dɪktəbl/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/predictable; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "14025ff3d14c3e789b171d927597e4dfe1f0da434dad67e921141db46c2f08e0", "bytes": 6956, "duration": 1.0499999999999972, "listening_verified": false}, "outperform": {"audio": "audio/eudic/outperform-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/outperform", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌaʊtpə'fɔːm/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/outperform; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "b2b6bf5dea561abfa1451e41fdfac6954f06f064beae82158a37c961a7ef6375", "bytes": 7748, "duration": 1.2800000000000011, "listening_verified": false}, "bumped into": {"audio": "https://upload.wikimedia.org/wikipedia/commons/3/31/En-au-bump_into.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-bump_into.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"bump into\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/bumped%20into", "recording_kind": "dictionary_recording"}, "contentment": {"audio": "audio/eudic/contentment-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29udGVudG1lbnQ%3D", "source": "https://dict.eudic.net/dicts/en/contentment", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/kən'tentmənt/", "bytes": 19584, "sha256": "db8838047f364ca879a75497814275f14870e962ca2ac5af512f18b28a390359", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "gratification": {"audio": "audio/eudic/gratification-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZ3JhdGlmaWNhdGlvbg%3D%3D", "source": "https://dict.eudic.net/dicts/en/gratification", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ˌɡrætɪfɪ'keɪʃn/", "bytes": 22176, "sha256": "808c4abde9d9398badf416e467f70ecbef8642fb105b1700e08a68370d5123df", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "put up with": {"audio": "https://upload.wikimedia.org/wikipedia/commons/9/9c/En-au-put_up_with.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-put_up_with.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"put up with\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/put%20up%20with", "recording_kind": "dictionary_recording"}, "collapse": {"audio": "audio/eudic/collapse-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29sbGFwc2U%3D", "source": "https://dict.eudic.net/dicts/en/collapse", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/kə'læps/", "bytes": 7294, "sha256": "2a48bfc2e2fba1930b9c92432be6622e3a7f9d717acb034c4bcfa59c996d0919", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "heir": {"audio": "audio/eudic/heir-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaGVpcg%3D%3D", "source": "https://dict.eudic.net/dicts/en/heir", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/eə(r)/", "bytes": 5204, "sha256": "3b35a9ec60c76686b23afb48a7e7ea82f5b5da43dd33439ccd2ba3011aff329a", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "sacrifice": {"audio": "audio/eudic/sacrifice-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/sacrifice", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'sækrɪfaɪs/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/sacrifice; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "2f146ba07ec4813e0e773f1b7f817eefa1abbbf330eecad65bc5b0ac8d576b23", "bytes": 7316, "duration": 1.1799999999999926, "listening_verified": false}, "automate": {"audio": "audio/eudic/automate-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXV0b21hdGU%3D", "source": "https://dict.eudic.net/dicts/en/automate", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'ɔːtəmeɪt/", "bytes": 6249, "sha256": "ab10fb45a6e8dc3ff3f11753809c8c8ce3f9bef344e22a9e12e5e979c04a1e46", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "miserable": {"audio": "audio/eudic/miserable-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/miserable", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'mɪzrəbl/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/miserable; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "34865e09473766dd480e9fc50a07a9f0ffcee21c278e81a3b1980adbb0f2336e", "bytes": 7280, "duration": 1.0299999999999976, "listening_verified": false}, "materially": {"audio": "audio/eudic/materially-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/materially", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/mə'tɪəriəli/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/materially; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "eb1203bc141e7abcb1731714c5b36c24024bd753b3d55a488b43822f19ce32a1", "bytes": 7568, "duration": 1.0800000000000054, "listening_verified": false}, "on credit": {"audio": "https://upload.wikimedia.org/wikipedia/commons/c/c3/LL-Q1860_%28eng%29-Vealhurl-on_credit.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-on_credit.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/on%20credit", "recording_kind": "dictionary_recording"}, "frugal": {"audio": "audio/eudic/frugal-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZnJ1Z2Fs", "source": "https://dict.eudic.net/dicts/en/frugal", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'fruːɡl/", "bytes": 7921, "sha256": "37494f5896b16eaf7f82a11c8ef8272f34458f1fcd9343dc21a1fe76156dd6cc", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "distraught": {"audio": "audio/eudic/distraught-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZGlzdHJhdWdodA%3D%3D", "source": "https://dict.eudic.net/dicts/en/distraught", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/dɪ'strɔːt/", "bytes": 7921, "sha256": "0e6a5aaca11c15b59f96fa5a74cba995526882f798f75b0dcd05cf37deb8afd1", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "wayward": {"audio": "audio/eudic/wayward-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/wayward", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'weɪwəd/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/wayward; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "5f33f1f052daad8e4dc7940a98cb4d5c6539d4fbed2e87e807b9586e38fd5642", "bytes": 5588, "duration": 0.8400000000000034, "listening_verified": false}, "generation": {"audio": "audio/eudic/generation-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZ2VuZXJhdGlvbg%3D%3D", "source": "https://dict.eudic.net/dicts/en/generation", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ˌdʒenə'reɪʃn/", "bytes": 8339, "sha256": "80b75a3f76eca8d63bc46fbea1cc91cbf44d6794101cc78f0753e6ff86e99ccc", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "overcome": {"audio": "audio/eudic/overcome-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/overcome", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌəʊvə'kʌm/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/overcome; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "4e338e22825eded35256f9550851542aa1a3b5fceaf921ca12c468b8d3abd1de", "bytes": 7064, "duration": 1.1299999999999955, "listening_verified": false}, "get over": {"audio": "https://upload.wikimedia.org/wikipedia/commons/b/b6/En-au-get_over.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-get_over.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"get over\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/get%20over", "recording_kind": "dictionary_recording"}, "easier said than done": {"audio": "https://upload.wikimedia.org/wikipedia/commons/a/ab/En-au-easier_said_than_done.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-easier_said_than_done.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"easier said than done\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/easier%20said%20than%20done", "recording_kind": "dictionary_recording"}, "mortgage": {"audio": "audio/eudic/mortgage-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/mortgage", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'mɔːɡɪdʒ/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/mortgage; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "693a113ab603f7a84462297819f2d9bc7b44ac884ed6aecf32b777348bcc415f", "bytes": 6668, "duration": 1.0700000000000003, "listening_verified": false}, "dive in": {"audio": "https://upload.wikimedia.org/wikipedia/commons/e/ec/En-au-dive_in.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-dive_in.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"dive in\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/dive%20in", "recording_kind": "dictionary_recording"}, "expectations": {"audio": "https://upload.wikimedia.org/wikipedia/commons/6/61/En-us-expectations.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-expectations.ogg", "license": {"name": "CC BY-SA 3.0", "url": "http://creativecommons.org/licenses/by-sa/3.0/"}, "dictionary": "https://en.wiktionary.org/wiki/expectations", "accent": "US", "artist": "Neskaya", "description": "Audio pronunciation of the term 'expectations' in United States English."}, "shorthand": {"audio": "audio/eudic/shorthand-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/shorthand", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'ʃɔːthænd/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/shorthand; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "31fe750af15f5c64224702e75c7ca1e60a52048bd8b4f410a9f432b9ae7e8d18", "bytes": 6920, "duration": 1.019999999999996, "listening_verified": false}, "treadmill": {"audio": "audio/eudic/treadmill-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/treadmill", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'tredmɪl/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/treadmill; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "d77234d1fffc69caea2edb86d482579313cbc2b696701c67c6a3c0b9b12308de", "bytes": 5624, "duration": 0.8799999999999955, "listening_verified": false}, "grueling": {"audio": "audio/eudic/grueling-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZ3J1ZWxpbmc%3D", "source": "https://dict.eudic.net/dicts/en/grueling", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'ɡruəliŋ/", "bytes": 17280, "sha256": "842e52509708a2b22e0e9b192f8107d4aed57bf3a005f45b55dfc0a2c771b7b6", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "inflation": {"audio": "audio/eudic/inflation-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaW5mbGF0aW9u", "source": "https://dict.eudic.net/dicts/en/inflation", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪn'fleɪʃn/", "bytes": 8966, "sha256": "5247582aadab87a2c46a1b64c43d21419372859be8c1982316b9096718657c24", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "self-reflection": {"audio": "audio/eudic/self-reflection-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/self-reflection", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌself rɪ'flekʃn/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/self-reflection; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "95340833880d066eb2cfebb7f7d6b955f20701867f52d079c6fb2174792e6d88", "bytes": 8648, "duration": 1.289999999999992, "listening_verified": false}, "envy": {"audio": "audio/eudic/envy-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZW52eQ%3D%3D", "source": "https://dict.eudic.net/dicts/en/envy", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'envi/", "bytes": 5831, "sha256": "c00f65be6666ddecf1737b8d30dcae649881dd0b2cab76839b75eeb463b902da", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "catch up": {"audio": "https://upload.wikimedia.org/wikipedia/commons/e/ef/LL-Q1860_%28eng%29-Vealhurl-catch_up.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-catch_up.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/catch%20up", "recording_kind": "dictionary_recording"}, "wishy-washy": {"audio": "audio/eudic/wishy-washy-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/wishy-washy", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'wɪʃi wɒʃi/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/wishy-washy; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "9d79a1faa8845f171081e43281732d427488419a12aa239c1d891daa81a21021", "bytes": 6164, "duration": 1.0199999999999818, "listening_verified": false}, "intuitively": {"audio": "audio/eudic/intuitively-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaW50dWl0aXZlbHk%3D", "source": "https://dict.eudic.net/dicts/en/intuitively", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪn'tjuːɪtɪvli/", "bytes": 19872, "sha256": "29f8ab8098ce17796abbe5568a992bf148e6bb987d1d62812617647efd20c279", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "geopolitics": {"audio": "audio/eudic/geopolitics-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZ2VvcG9saXRpY3M%3D", "source": "https://dict.eudic.net/dicts/en/geopolitics", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ˌdʒiːəʊ'pɒlətɪks/", "bytes": 11055, "sha256": "fb064b188eafdb4deaf25da772f4f6174a61cf95983e972598bdbc6939ab0274", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "embarrassed": {"audio": "audio/eudic/embarrassed-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZW1iYXJyYXNzZWQ%3D", "source": "https://dict.eudic.net/dicts/en/embarrassed", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪm'bærəst/", "bytes": 7503, "sha256": "2054afb3f68817661d65b58b6d0bfe1516ae33101ee88aedaf8ac2765326e48f", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "levers": {"audio": "audio/eudic/levers-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/levers", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˈlevəz/", "human_evidence": "Native Eudic UK dictionary button with exact target levers; user-authorized App recording method, no document TTS.", "capture_method": "App-only audio; silence trimmed; normal speed", "sha256": "c190e2d90d8c08846d992c2b3a9b9127c2856676c540d2a68a28891617351e2f", "listening_verified": false}, "valet": {"audio": "audio/eudic/valet-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/valet", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'væleɪ/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/valet; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "797bbee05d8bdc1bc0d38316a67d793c2b352b76e8fe514ee14a91f7c7e130f5", "bytes": 5696, "duration": 0.8400000000000034, "listening_verified": false}, "to begin with": {"audio": "https://upload.wikimedia.org/wikipedia/commons/7/7e/En-us-to_begin_with.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-to_begin_with.ogg", "artist": "Steve Shives", "description": "Recording of an American man pronouncing the English expression ‘to begin with’.", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "US", "dictionary": "https://en.wiktionary.org/wiki/to%20begin%20with", "recording_kind": "dictionary_recording"}, "paycheck": {"audio": "audio/eudic/paycheck-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/paycheck", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˈpeitʃek/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/paycheck; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "cb3b76b1f3a28da38c9f8cd8ce738be155d8cc7b7a9d4181f2eaa4280521c777", "bytes": 6488, "duration": 1.009999999999991, "listening_verified": false}, "distilled": {"audio": "audio/eudic/distilled-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZGlzdGlsbGVk", "source": "https://dict.eudic.net/dicts/en/distilled", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/dɪs'tɪld/", "bytes": 18432, "sha256": "988cf760c347d999f23f4681a61d926ada88456381497df249ae579ada5ad5b8", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "compounding": {"audio": "audio/eudic/compounding-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29tcG91bmRpbmc%3D", "source": "https://dict.eudic.net/dicts/en/compounding", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/kəm'paʊndɪŋ/", "bytes": 20736, "sha256": "e69829b063f223a0774e31c3306d1a6c4a3f4254936cab0788f63ea1162d6453", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "whatnot": {"audio": "audio/eudic/whatnot-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/whatnot", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'wɒtnɒt/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/whatnot; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "2ad20d10f1ad28e18d621d2eb9ab515ca3d51b2f311353e9bdcec25bb230894a", "bytes": 4832, "duration": 0.799999999999983, "listening_verified": false}, "attainable": {"audio": "audio/eudic/attainable-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/attainable", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/əˈteɪnəbl/", "human_evidence": "Native Eudic UK dictionary button with exact target attainable; user-authorized App recording method, no document TTS.", "capture_method": "App-only audio; silence trimmed; normal speed", "sha256": "4da90e1f18e8fe0cb7cc718051ad6548dd1a9ab245a46e38fdd2288d49ac8c8b", "listening_verified": false}, "quantifiable": {"audio": "audio/eudic/quantifiable-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/quantifiable", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'kwɒntɪfaɪəbl/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/quantifiable; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "2f223138b7a56ae201805717982772e05979744ee9358c5b40cce9c562f5d287", "bytes": 7208, "duration": 1.0799999999999983, "listening_verified": false}, "prestige": {"audio": "audio/eudic/prestige-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/prestige", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/pre'stiːʒ/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/prestige; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "8e36da03068845f50a750d4fd0da604d9be4fc7393dc0a89739f5c6e9c7d321c", "bytes": 6488, "duration": 1.0999999999999943, "listening_verified": false}, "tombstone": {"audio": "audio/eudic/tombstone-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/tombstone", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'tuːmstəʊn/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/tombstone; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "deb44d3ff508e39b41f81a8eae46fd50f97ec013c2afbdb2761d15123efc476f", "bytes": 6200, "duration": 1.0199999999999818, "listening_verified": false}, "profound": {"audio": "audio/eudic/profound-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/profound", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/prə'faʊnd/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/profound; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "4f07c991f740361ecb6dd0538046ce299c32de1d34f6766744bd0d4e53740167", "bytes": 6308, "duration": 1.0600000000000023, "listening_verified": false}, "might as well": {"audio": "https://upload.wikimedia.org/wikipedia/commons/b/bd/En-au-might_as_well.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-might_as_well.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"might as well\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/might%20as%20well", "recording_kind": "dictionary_recording"}, "shame": {"audio": "audio/eudic/shame-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/shame", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ʃeɪm/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/shame; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "8be443c5641cdb185d84f55f445019827c2e8327f781bb431cfd1a2d2a2535bb", "bytes": 5552, "duration": 0.9299999999999784, "listening_verified": false}, "liens": {"audio": "audio/eudic/liens-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/liens", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˈliːənz/", "human_evidence": "Captured exact native dictionary button cmd://Speak/_uk_/liens. App displays base-form IPA; plural IPA separately follows Cambridge lien /ˈliːən/ plus voiced plural /z/. Actual plural ending not yet independently heard.", "phonetic_source": "https://dictionary.cambridge.org/pronunciation/english/lien", "capture_method": "App-only audio, no microphone; silence trimmed, original speed", "sha256": "af2d1674b13ea45280c1e2e07c0c25093d32d1a006540b8b0ea03efa0cda90e8", "listening_verified": false}, "worthless": {"audio": "audio/eudic/worthless-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/worthless", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'wɜːθləs/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/worthless; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "23e5196d01075b3b0c6308a0dbd6a02153c990519f0aa5e4f8e41d28de791336", "bytes": 5516, "duration": 0.950000000000017, "listening_verified": false}, "noble": {"audio": "audio/eudic/noble-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/noble", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'nəʊbl/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/noble; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "aefb2e2dcac542ca2e25af9aff22c77c2ef5b328d5d4b0697ce045d10f9dbab4", "bytes": 6236, "duration": 0.9699999999999989, "listening_verified": false}, "savings account": {"audio": "https://upload.wikimedia.org/wikipedia/commons/3/31/LL-Q1860_%28eng%29-Flame%2C_not_lame-savings_account.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Flame%2C_not_lame-savings_account.wav", "artist": "Speaker: Flame, not lame\nRecorder: Flame, not lame", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/savings%20account", "recording_kind": "dictionary_recording"}, "broke": {"audio": "audio/eudic/broke-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYnJva2U%3D", "source": "https://dict.eudic.net/dicts/en/broke", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/brəʊk/", "bytes": 5831, "sha256": "b9c557e1616338ebb3d0ee30f4d505196c07b464d42ab6739e69bdea79bdfee9", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "empathy": {"audio": "audio/eudic/empathy-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZW1wYXRoeQ%3D%3D", "source": "https://dict.eudic.net/dicts/en/empathy", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'empəθi/", "bytes": 6667, "sha256": "65178212911e3e9d131e988bf2d2246e75561f7f0967834e01782eaf1d6ff97e", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "necessarily": {"audio": "audio/eudic/necessarily-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/necessarily", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌnesə'serəli/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/necessarily; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "9ded0e502e2430ca695bf3af51131a44018626893833e3bcd5797241b65ee610", "bytes": 8144, "duration": 1.1400000000000006, "listening_verified": false}, "goalpost": {"audio": "audio/eudic/goalpost-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/goalpost", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˈɡəʊlpəʊst/", "human_evidence": "Native Eudic UK dictionary button cmd://Speak/_uk_/goalpost, recorded via user-approved App method; no document TTS.", "capture_method": "App-only audio, no microphone; trimmed silence, normal speed", "sha256": "ed9c497ab60fa814c77f7a9d5cb5631f1eb8343a8c98a8cd24dc3f3e06996b5b", "bytes": 13238, "listening_verified": false}, "uncertainty": {"audio": "audio/eudic/uncertainty-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/uncertainty", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ʌn'sɜːtnti/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/uncertainty; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "8f90051a5f113747f4ea556bd756abc2f3535f8b6d390f47121f11fd1e6c832e", "bytes": 7028, "duration": 1.1699999999999875, "listening_verified": false}, "flex": {"audio": "audio/eudic/flex-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZmxleA%3D%3D", "source": "https://dict.eudic.net/dicts/en/flex", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/fleks/", "bytes": 8966, "sha256": "376b456d4cae5c63ff8ac5415604090b8fb8f212d7c19738a694badbad7288fb", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "antidote": {"audio": "audio/eudic/antidote-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYW50aWRvdGU%3D", "source": "https://dict.eudic.net/dicts/en/antidote", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'æntidəʊt/", "bytes": 6876, "sha256": "c242ee098af6714dbdbb7ee23011f2b55b2d7625615e09039b54099c3cd3f4ea", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "unpack": {"audio": "audio/eudic/unpack-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/unpack", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌʌn'pæk/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/unpack; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "a75d7e4cab4ef68be2dab987e0ecfd1594381d0155cedd2a173abf33fb9bdefd", "bytes": 6092, "duration": 0.9099999999999966, "listening_verified": false}, "black and white": {"audio": "https://upload.wikimedia.org/wikipedia/commons/6/69/En-au-black_and_white.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-black_and_white.ogg", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "dictionary": "https://en.wiktionary.org/wiki/black%20and%20white", "accent": "other English accent", "artist": "Commander Keane", "description": "Pronunciation in English of \"black and white\". Male, Australian accent."}, "ignorance": {"audio": "audio/eudic/ignorance-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaWdub3JhbmNl", "source": "https://dict.eudic.net/dicts/en/ignorance", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'ɪɡnərəns/", "bytes": 7712, "sha256": "7219a9a78058fd96ee6c47f4a8bf1203da52c762db31fa555cd450a75c8fe970", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "clear as day": {"audio": "https://upload.wikimedia.org/wikipedia/commons/d/d8/En-au-clear_as_day.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-clear_as_day.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"clear as day\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/clear%20as%20day", "recording_kind": "dictionary_recording"}, "impoverished": {"audio": "audio/eudic/impoverished-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaW1wb3ZlcmlzaGVk", "source": "https://dict.eudic.net/dicts/en/impoverished", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪm'pɒvərɪʃt/", "bytes": 8757, "sha256": "f29c06dd287be61fb36c2d69ac31f534f7ad5ad947c26030a5c20890cb5f9479", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "humble": {"audio": "audio/eudic/humble-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaHVtYmxl", "source": "https://dict.eudic.net/dicts/en/humble", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'hʌmbl/", "bytes": 9593, "sha256": "80c725d4d6e613c9b794503e870687f1a5d0cb8c87314668a6ee4545f243307c", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "overwhelming": {"audio": "audio/eudic/overwhelming-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/overwhelming", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌəʊvə'welmɪŋ/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/overwhelming; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "3836ad3730d312ee76455e23837a7713768ede95496adff5eb15c25baa249eca", "bytes": 7136, "duration": 1.190000000000012, "listening_verified": false}, "cushion": {"audio": "audio/eudic/cushion-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY3VzaGlvbg%3D%3D", "source": "https://dict.eudic.net/dicts/en/cushion", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'kʊʃn/", "bytes": 6458, "sha256": "00c2dda33f5d36851fcbced4f66231be1ada73d103f029b48c7626c703f6d487", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "fragile": {"audio": "audio/eudic/fragile-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZnJhZ2lsZQ%3D%3D", "source": "https://dict.eudic.net/dicts/en/fragile", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'frædʒaɪl/", "bytes": 8757, "sha256": "3ca7030d3a54c2f943cd1af3f2af615b32227da32f9da706aa92722edcecc22f", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "guilt": {"audio": "audio/eudic/guilt-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZ3VpbHQ%3D", "source": "https://dict.eudic.net/dicts/en/guilt", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɡɪlt/", "bytes": 4995, "sha256": "b00b4b5df2a922eefdb52d51725cac47016a4525a241e54c1a2c4a12820a58be", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "mindblowing": {"audio": "audio/eudic/mind-blowing-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/mind-blowing", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˈmaɪnd bləʊɪŋ/", "human_evidence": "Native Eudic UK dictionary button cmd://Speak/_uk_/mind-blowing; App recording method authorized by user; no document TTS.", "capture_method": "App-only audio; no microphone; silence trimmed; normal speed", "sha256": "6191cf3a49ff68cea61c5cd7ef835e61b3479c58ae4b2096d4c8d51ec5cbb481", "bytes": 14822, "listening_verified": false}, "quality of life": {"audio": "https://upload.wikimedia.org/wikipedia/commons/c/c6/En-us-quality_of_life.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-quality_of_life.ogg", "artist": "Steve Shives", "description": "Recording of an American man pronouncing the English expression ‘quality of life’.", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "US", "dictionary": "https://en.wiktionary.org/wiki/quality%20of%20life", "recording_kind": "dictionary_recording"}, "compound interest": {"audio": "https://upload.wikimedia.org/wikipedia/commons/1/19/LL-Q1860_%28eng%29-Vealhurl-compound_interest.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-compound_interest.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/compound%20interest", "recording_kind": "dictionary_recording"}, "gibberish": {"audio": "audio/eudic/gibberish-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/gibberish", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˈdʒɪbərɪʃ/", "human_evidence": "Native Eudic UK dictionary button with exact target gibberish; user-authorized App recording method, no document TTS.", "capture_method": "App-only audio; silence trimmed; normal speed", "sha256": "67d0fde5d277d30b297ce061602db6e7a98be2c9cc89d367a671e20f87731f8b", "listening_verified": false}, "selfish": {"audio": "audio/eudic/selfish-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/selfish", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'selfɪʃ/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/selfish; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "55c6f6cd529ac4f2e1a8cadd41c9adc2a85f11fd2c02d1794118e8cca64112de", "bytes": 5768, "duration": 0.9899999999999807, "listening_verified": false}, "striving": {"audio": "https://upload.wikimedia.org/wikipedia/commons/3/3e/En-us-striving.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-striving.ogg", "license": {"name": "CC BY-SA 3.0", "url": "http://creativecommons.org/licenses/by-sa/3.0/"}, "dictionary": "https://en.wiktionary.org/wiki/striving", "accent": "US", "artist": "Neskaya", "description": "Audio pronunciation of the term 'striving' in United States English."}, "consistently": {"audio": "audio/eudic/consistently-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29uc2lzdGVudGx5", "source": "https://dict.eudic.net/dicts/en/consistently", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/kən'sɪstəntli/", "bytes": 19584, "sha256": "8feb84221c02dadad0b027133bd6a7d8e8e56fe6d8eb4eb8ba43ceea0d7b0b47", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "fathom": {"audio": "audio/eudic/fathom-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZmF0aG9t", "source": "https://dict.eudic.net/dicts/en/fathom", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'fæðəm/", "bytes": 6458, "sha256": "ba5fb28d021e1a19bfa4ac74723f3f85122faa032140252719fa8e202fa8bfa8", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "inheritance": {"audio": "audio/eudic/inheritance-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaW5oZXJpdGFuY2U%3D", "source": "https://dict.eudic.net/dicts/en/inheritance", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪn'herɪtəns/", "bytes": 8548, "sha256": "37c265dd43d202ab886fb06f2ca50690f7dfcd90e65c5412c1f17c6659a90bfe", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "portfolio": {"audio": "audio/eudic/portfolio-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/portfolio", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/pɔːt'fəʊliəʊ/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/portfolio; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "9a038fb98b39eb87887b78197841a3c272342f08e89db172838471fe1b7300e7", "bytes": 7568, "duration": 1.2099999999999937, "listening_verified": false}, "envious": {"audio": "audio/eudic/envious-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZW52aW91cw%3D%3D", "source": "https://dict.eudic.net/dicts/en/envious", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'enviəs/", "bytes": 7294, "sha256": "98bc2ccb51c9e8f0527005300570075939732238e924de8d04c7caf44b3f2164", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "realization": {"audio": "audio/eudic/realization-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/realization", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌriːəlaɪ'zeɪʃn/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/realization; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "43aded4c7c77644e5deeed0e3c0f6c921cbf870b7cc9bf1d216aa70e1997b226", "bytes": 7460, "duration": 1.2900000000000063, "listening_verified": false}, "biased": {"audio": "audio/eudic/biased-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYmlhc2Vk", "source": "https://dict.eudic.net/dicts/en/biased", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'baɪəst/", "bytes": 8130, "sha256": "d2374e569463ae324efddbae30ebb284a42cea719fa95444825e3a7dc128e08e", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "accumulated": {"audio": "https://upload.wikimedia.org/wikipedia/commons/e/e2/LL-Q1860_%28eng%29-Persent101-accumulated.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Persent101-accumulated.wav", "artist": "Speaker: Persent101\nRecorder: Persent101", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/accumulated", "recording_kind": "dictionary_recording"}, "automation": {"audio": "audio/eudic/automation-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXV0b21hdGlvbg%3D%3D", "source": "https://dict.eudic.net/dicts/en/automation", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ˌɔːtə'meɪʃn/", "bytes": 7503, "sha256": "080572d563647c9baca7d9069cdd25c9987562415db13097f19a8f23ba79a4c5", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "cognizant": {"audio": "audio/eudic/cognizant-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29nbml6YW50", "source": "https://dict.eudic.net/dicts/en/cognizant", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'kɒɡnɪzənt/", "bytes": 18432, "sha256": "6d5c88a579bb99b8f681c062a71fee2de1b63bd73db3349951562cd77f69ce56", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "modest": {"audio": "audio/eudic/modest-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/modest", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'mɒdɪst/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/modest; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "7f8428a7489f50191912846aa932878f86620b74b467719ab55a897fd85b353b", "bytes": 6380, "duration": 0.9700000000000024, "listening_verified": false}, "look back": {"audio": "https://upload.wikimedia.org/wikipedia/commons/e/e6/LL-Q1860_%28eng%29-Vealhurl-look_back.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-look_back.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/look%20back", "recording_kind": "dictionary_recording"}, "conscious": {"audio": "audio/eudic/conscious-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29uc2Npb3Vz", "source": "https://dict.eudic.net/dicts/en/conscious", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'kɒnʃəs/", "bytes": 7085, "sha256": "78bfbf70d9451b08956e9c3d36d3be6cf347411da3d73131bfce7222e1ff4e62", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "significant": {"audio": "audio/eudic/significant-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/significant", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/sɪɡ'nɪfɪkənt/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/significant; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "db907c790c1f45d70fe362bd20b3591c4fa289817e3f371a8edfda7a39a1bff1", "bytes": 7064, "duration": 1.1299999999999955, "listening_verified": false}, "discipline": {"audio": "audio/eudic/discipline-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZGlzY2lwbGluZQ%3D%3D", "source": "https://dict.eudic.net/dicts/en/discipline", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'dɪsəplɪn/", "bytes": 7294, "sha256": "c91e9be3563bc6308c53baf64b09d8eb5a483ec15cd509b240d686574a7ecc58", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "marginally": {"audio": "audio/eudic/marginally-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/marginally", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'mɑːdʒɪnəli/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/marginally; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "1df6d8d3020fcb7ca8ba224e4106a7c89ca9eb9c63a142239eb07b704bb82308", "bytes": 6308, "duration": 1.009999999999998, "listening_verified": false}, "psychologist": {"audio": "audio/eudic/psychologist-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/psychologist", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/saɪ'kɒlədʒɪst/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/psychologist; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "d35ea7d9d7e94403ee17d79834883cff2978db0bb8597f5e9c1b94086062f31c", "bytes": 7856, "duration": 1.2000000000000028, "listening_verified": false}, "embarrassment": {"audio": "audio/eudic/embarrassment-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZW1iYXJyYXNzbWVudA%3D%3D", "source": "https://dict.eudic.net/dicts/en/embarrassment", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪm'bærəsmənt/", "bytes": 9802, "sha256": "c8d256e1aa1489698b59f6001b47f38953df0e65beaf84c310c3cf49e127aa44", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "fickle": {"audio": "audio/eudic/fickle-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZmlja2xl", "source": "https://dict.eudic.net/dicts/en/fickle", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'fɪkl/", "bytes": 7921, "sha256": "6a292430a9be3be5996733f4cecc9c5b05fe65bafb9a18d19a64bed0d2e68d4f", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "downshift": {"audio": "audio/eudic/downshift-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZG93bnNoaWZ0", "source": "https://dict.eudic.net/dicts/en/downshift", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'daʊnʃɪft/", "bytes": 7503, "sha256": "4dcc6811feff8b2809d997a35838e09da0c4ef747735d84c3f8ddadf20dfdf03", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "overdose": {"audio": "audio/eudic/overdose-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/overdose", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'əʊvədəʊs/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/overdose; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "aa19c6dbea24e2f7184c7f77363f54885ffbf3ae174ac33ac1702bb1a9ae3af1", "bytes": 7244, "duration": 1.0900000000000034, "listening_verified": false}, "flashy": {"audio": "audio/eudic/flashy-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZmxhc2h5", "source": "https://dict.eudic.net/dicts/en/flashy", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'flæʃi/", "bytes": 11264, "sha256": "a3cfde2d5ff6e3475db4fd484186c9157cb64d8009d89b0d4912c87bd0b50775", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "status": {"audio": "audio/eudic/status-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/status", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'steɪtəs/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/status; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "6830fde8d4ea2cea3e8fff4d0484b31ec8b25aa5ead375d1defad52b0f05af7a", "bytes": 6560, "duration": 1.0100000000000193, "listening_verified": false}, "ashamed": {"audio": "audio/eudic/ashamed-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXNoYW1lZA%3D%3D", "source": "https://dict.eudic.net/dicts/en/ashamed", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ə'ʃeɪmd/", "bytes": 7294, "sha256": "d2ce17404066a7018a8cef4961d4432cbbfadabb8c9c9508262eae8471978257", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "cost of living": {"audio": "https://upload.wikimedia.org/wikipedia/commons/6/6d/LL-Q1860_%28eng%29-Vealhurl-cost_of_living.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-cost_of_living.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/cost%20of%20living", "recording_kind": "dictionary_recording"}, "board of directors": {"audio": "https://upload.wikimedia.org/wikipedia/commons/b/b0/LL-Q1860_%28eng%29-Vealhurl-board_of_directors.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-board_of_directors.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/board%20of%20directors", "recording_kind": "dictionary_recording"}, "gracious": {"audio": "audio/eudic/gracious-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZ3JhY2lvdXM%3D", "source": "https://dict.eudic.net/dicts/en/gracious", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'ɡreɪʃəs/", "bytes": 6876, "sha256": "bc0b5e22f5e4cade3eb563a888ca8d193097cf36ae9810b87c21c71078294b00", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "rack up": {"audio": "https://upload.wikimedia.org/wikipedia/commons/5/57/En-au-rack_up.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-rack_up.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"rack up\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/rack%20up", "recording_kind": "dictionary_recording"}, "mandatory": {"audio": "audio/eudic/mandatory-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/mandatory", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'mændətəri/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/mandatory; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "28bf7d0e72566c866ee9c9aef681220b855eac8076c1d21a6a0cb2ec4e25e014", "bytes": 6452, "duration": 0.9600000000000009, "listening_verified": false}, "yolo": {"audio": "https://upload.wikimedia.org/wikipedia/commons/1/19/En-us-yolo.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-yolo.ogg", "artist": "Eric Polk", "description": "English pronunciation of the California county of Yolo", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "US"}, "volatility": {"audio": "audio/eudic/volatility-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/volatility", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌvɒlə'tɪləti/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/volatility; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "b08bdebb700f350a452623d1a09c795944d50375a3af892e725c96a4d25d269d", "bytes": 6560, "duration": 0.9399999999999977, "listening_verified": false}, "yardstick": {"audio": "audio/eudic/yardstick-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/yardstick", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'jɑːdstɪk/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/yardstick; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "825a98c61b54db207d7efe3651bff587d528f3db1bf0382ac84391bb7df1199c", "bytes": 5660, "duration": 0.9299999999999784, "listening_verified": false}, "obligation": {"audio": "audio/eudic/obligation-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/obligation", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌɒblɪ'ɡeɪʃn/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/obligation; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "a65f499a46f6cc9858b139f0d9b4b623bef69c0eb72069414a88fcd49429857c", "bytes": 7136, "duration": 1.1000000000000014, "listening_verified": false}, "validation": {"audio": "audio/eudic/validation-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/validation", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌvælɪˈdeɪʃn/", "human_evidence": "Native Eudic UK dictionary button with exact target validation; user-authorized App recording method, no document TTS.", "capture_method": "App-only audio; silence trimmed; normal speed", "sha256": "f605bb4c59bdee1ffac64472cf73c261be495a3c616ba56968cbbeabbd5632e3", "listening_verified": false}, "aspiring": {"audio": "audio/eudic/aspiring-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXNwaXJpbmc%3D", "source": "https://dict.eudic.net/dicts/en/aspiring", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ə'spaɪərɪŋ/", "bytes": 7712, "sha256": "0f42e5348e8c3854ac951ec4e9331d5fa86bf9ad9787faa117786777f3ed6b50", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "absurdly": {"audio": "audio/eudic/absurdly-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYWJzdXJkbHk%3D", "source": "https://dict.eudic.net/dicts/en/absurdly", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/əb'sɜːdli/", "bytes": 18432, "sha256": "85e5889cafd888d606b94d2166dce28ceeeacaff719cd888763ec8e44dedcceb", "format": "MPEG ADTS, layer III, v2,  96 kbps, 24 kHz, Monaural"}, "diligent": {"audio": "audio/eudic/diligent-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZGlsaWdlbnQ%3D", "source": "https://dict.eudic.net/dicts/en/diligent", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'dɪlɪdʒənt/", "bytes": 6458, "sha256": "9dcaf74c8b015510a15a3fafde11a251449f63099535c17d0a72027a583ae149", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "absurd": {"audio": "audio/eudic/absurd-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYWJzdXJk", "source": "https://dict.eudic.net/dicts/en/absurd", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/əb'sɜːd/", "bytes": 7712, "sha256": "44859b70e9d887af21e878662eae1329b9185d28c0cb576bc6549572703e2054", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "gratitude": {"audio": "audio/eudic/gratitude-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZ3JhdGl0dWRl", "source": "https://dict.eudic.net/dicts/en/gratitude", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'ɡrætɪtjuːd/", "bytes": 7294, "sha256": "a926465109ae9b4cce543b461b19528b9d8defb3aa116910e4156e8d97b573e0", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "self-centered": {"audio": "audio/eudic/self-centered-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/self-centered", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌself'sentəd/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/self-centered; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "0f60a0faf2dbed2c93dbf8656e3efd20602f5f31957573fc6735ba35a16105ac", "bytes": 6992, "duration": 1.1200000000000045, "listening_verified": false}, "astute": {"audio": "audio/eudic/astute-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXN0dXRl", "source": "https://dict.eudic.net/dicts/en/astute", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ə'stjuːt/", "bytes": 5622, "sha256": "d5d12205a7653672677cc0f312ef5db83a22182f40f9e01d6a1cf55f7f79488b", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "ultimate": {"audio": "audio/eudic/ultimate-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/ultimate", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'ʌltɪmət/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/ultimate; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "d5abc6c1dd24565d0a2d993061a1bced51a4e1aec49d7e0196c243fcd649155f", "bytes": 5336, "duration": 0.8899999999999864, "listening_verified": false}, "trauma": {"audio": "audio/eudic/trauma-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/trauma", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'trɔːmə/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/trauma; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "164d2c9d04bca49c94b52a7e5b99cde064330973c9f3382a1ae8405bbf3f4bff", "bytes": 4508, "duration": 0.8100000000000023, "listening_verified": false}, "keep up with": {"audio": "https://upload.wikimedia.org/wikipedia/commons/2/2a/En-us-keep_up_with.oga?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-keep_up_with.oga", "artist": "Paul2520", "description": "Audio pronunciation of the phrase \"keep up with\" in U.S. English (Midwestern accent).", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "US", "dictionary": "https://en.wiktionary.org/wiki/keep%20up%20with", "recording_kind": "dictionary_recording"}, "spectrum": {"audio": "audio/eudic/spectrum-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/spectrum", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'spektrəm/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/spectrum; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "055d34fbac31fb6e8d249abb14df48dab571c28018a69d32e726a71f2d8a4c13", "bytes": 6452, "duration": 1.0300000000000011, "listening_verified": false}, "expenses": {"audio": "https://upload.wikimedia.org/wikipedia/commons/1/1e/En-us-expenses.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-expenses.ogg", "license": {"name": "CC BY-SA 3.0", "url": "http://creativecommons.org/licenses/by-sa/3.0/"}, "dictionary": "https://en.wiktionary.org/wiki/expenses", "accent": "US", "artist": "Dvortygirl", "description": "Audio pronunciation of the term 'expenses' in United States English."}, "time and time again": {"audio": "https://upload.wikimedia.org/wikipedia/commons/8/86/En-us-time_and_time_again.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-time_and_time_again.ogg", "artist": "Steve Shives", "description": "Recording of an American man pronouncing the expression ‘time and time again’.", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "US", "dictionary": "https://en.wiktionary.org/wiki/time%20and%20time%20again", "recording_kind": "dictionary_recording"}, "connections": {"audio": "https://upload.wikimedia.org/wikipedia/commons/0/07/En-us-connections.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-connections.ogg", "license": {"name": "CC BY-SA 3.0", "url": "http://creativecommons.org/licenses/by-sa/3.0/"}, "dictionary": "https://en.wiktionary.org/wiki/connections", "accent": "US", "artist": "Neskaya", "description": "Audio pronunciation of the term 'connections' in United States English."}, "afford": {"audio": "audio/eudic/afford-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYWZmb3Jk", "source": "https://dict.eudic.net/dicts/en/afford", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ə'fɔːd/", "bytes": 6458, "sha256": "f12342bc724c4f0c0768fe2b860a1c1c92c439ffbdd96f19fc9354ed9a4e313f", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "distinction": {"audio": "audio/eudic/distinction-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZGlzdGluY3Rpb24%3D", "source": "https://dict.eudic.net/dicts/en/distinction", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/dɪ'stɪŋkʃn/", "bytes": 8548, "sha256": "e2950c5857c110f5c787d793b962891fc06174f5d433aad519810c8a3de2e5ef", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "set free": {"audio": "https://upload.wikimedia.org/wikipedia/commons/1/1a/LL-Q1860_%28eng%29-Vealhurl-set_free.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Vealhurl-set_free.wav", "artist": "Speaker: Vealhurl\nRecorder: Vealhurl", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/set%20free", "recording_kind": "dictionary_recording"}, "enduring": {"audio": "audio/eudic/enduring-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZW5kdXJpbmc%3D", "source": "https://dict.eudic.net/dicts/en/enduring", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ɪn'djʊərɪŋ/", "bytes": 7503, "sha256": "28309eb43e17394edbe2b597cab937adf9f0ddf968077a4ed8447bad19d8c3ee", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "utility": {"audio": "audio/eudic/utility-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/utility", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/juːˈtɪləti/", "human_evidence": "Recorded native Eudic dictionary UK pronunciation button cmd://Speak/_uk_/utility; not generated by this document. Human listening confirmation pending.", "capture_method": "ScreenCaptureKit restricted to com.eusoft.freeeudic audio; no microphone; silence trimmed only, normal speed", "sha256": "074b492f7e8136d672dcdd22d0b3e320ffe85b0c6912b486bc1dd3bb8aabe154", "bytes": 12206, "listening_verified": false}, "aspiration": {"audio": "audio/eudic/aspiration-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXNwaXJhdGlvbg%3D%3D", "source": "https://dict.eudic.net/dicts/en/aspiration", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ˌæspə'reɪʃn/", "bytes": 8130, "sha256": "9c1651f7f22c30c8401ae86e0cd42156572fa04c9540c816cc0002cef26473d6", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "satisfaction": {"audio": "audio/eudic/satisfaction-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/satisfaction", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌsætɪs'fækʃn/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/satisfaction; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "ef70fa50ab6598a6836144248e0d7ff2a13200c5866ad9e0c3aa0b352b6f34ce", "bytes": 7388, "duration": 1.2099999999999795, "listening_verified": false}, "impressed": {"audio": "https://upload.wikimedia.org/wikipedia/commons/8/85/En-us-impressed.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-us-impressed.ogg", "license": {"name": "CC BY-SA 3.0", "url": "http://creativecommons.org/licenses/by-sa/3.0/"}, "dictionary": "https://en.wiktionary.org/wiki/impressed", "accent": "US", "artist": "Dvortygirl", "description": "Audio pronunciation of the term 'impressed' in United States English."}, "flawed": {"audio": "audio/eudic/flawed-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZmxhd2Vk", "source": "https://dict.eudic.net/dicts/en/flawed", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/flɔːd/", "bytes": 10011, "sha256": "f820051adcdd1c5482e1e1e0b5c82f030abea44689ff1a30230750f9fee2917c", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "compelling": {"audio": "audio/eudic/compelling-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29tcGVsbGluZw%3D%3D", "source": "https://dict.eudic.net/dicts/en/compelling", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/kəm'pelɪŋ/", "bytes": 7712, "sha256": "55e3dee6ebc8c3388911b7f74b28c4404a0fdbab68f50f65b30934f7e3f97eaf", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "metric": {"audio": "audio/eudic/metric-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/metric", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'metrɪk/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/metric; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "9dd103e36faf0f49046047b954784c54ee17a47e6bae7957aeeb8880ea0e7278", "bytes": 6128, "duration": 1.0, "listening_verified": false}, "self-worth": {"audio": "audio/eudic/self-worth-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/self-worth", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌself 'wɜːθ/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/self-worth; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "ba6f052683c3c8a6ec32aa3a31c6f528860250b81c7042e9b6040621ae794587", "bytes": 6668, "duration": 1.1300000000000239, "listening_verified": false}, "satiation": {"audio": "audio/eudic/satiation-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/satiation", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌseɪʃiˈeɪʃn/", "human_evidence": "Native Eudic UK dictionary button with exact target satiation; user-authorized App recording method, no document TTS.", "capture_method": "App-only audio; silence trimmed; normal speed", "sha256": "b743b1ab6c370dbc9fbb8c44d592bdabc65ef0e97ad4dd7639d36974eb18005e", "listening_verified": false}, "of all time": {"audio": "https://upload.wikimedia.org/wikipedia/commons/5/5b/LL-Q1860_%28eng%29-Flame%2C_not_lame-of_all_time.wav?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3ALL-Q1860_%28eng%29-Flame%2C_not_lame-of_all_time.wav", "artist": "Speaker: Flame, not lame\nRecorder: Flame, not lame", "description": "Audio pronunciation file from the Lingua Libre  project. ", "license": {"name": "CC0", "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/of%20all%20time", "recording_kind": "dictionary_recording"}, "make it": {"audio": "https://upload.wikimedia.org/wikipedia/commons/f/f7/En-au-make_it.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-make_it.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"make it\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/make%20it", "recording_kind": "dictionary_recording"}, "mushy": {"audio": "audio/eudic/mushy-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/mushy", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/'mʌʃi/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/mushy; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "7e3922d50b4953f82d9f84271509c71a032fd23585bae32d0b910c3d7a88e38e", "bytes": 5264, "duration": 0.8400000000000034, "listening_verified": false}, "recession": {"audio": "audio/eudic/recession-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/recession", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/rɪ'seʃn/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/recession; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "1c8d3164086ad19bc889fabc3587352966da5903a35eb461b1f63f1b50ede0a9", "bytes": 6380, "duration": 0.9500000000000028, "listening_verified": false}, "intellectually": {"audio": "audio/eudic/intellectually-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNaW50ZWxsZWN0dWFsbHk%3D", "source": "https://dict.eudic.net/dicts/en/intellectually", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ˌɪntə'lektʃuəli/", "bytes": 7921, "sha256": "fe446e55154da71c6c5ad02e6ffc2797eca1d670f74c85c648623b0eff1329c6", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "end up": {"audio": "https://upload.wikimedia.org/wikipedia/commons/c/c5/En-au-end_up.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-end_up.ogg", "artist": "Commander Keane", "description": "Pronunciation in English of \"end up\". Male, Australian accent.", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "accent": "English (see source for accent)", "dictionary": "https://en.wiktionary.org/wiki/end%20up", "recording_kind": "dictionary_recording"}, "foothold": {"audio": "audio/eudic/foothold-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNZm9vdGhvbGQ%3D", "source": "https://dict.eudic.net/dicts/en/foothold", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'fʊthəʊld/", "bytes": 10220, "sha256": "7ffc4214430153ceb5aa863be606022b0ca11202fa14752ea7b3104681deee71", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "contextualize": {"audio": "audio/eudic/contextualize-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNY29udGV4dHVhbGl6ZQ%3D%3D", "source": "https://dict.eudic.net/dicts/en/contextualize", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/kən'tekstʃuəlaɪz/", "bytes": 11264, "sha256": "ef8020986a0ada7f38ef1fdba4aaf88274370e2b6f5e4ff8cdcb8c0eaa9c787f", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "relief": {"audio": "audio/eudic/relief-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/relief", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/rɪ'liːf/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/relief; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "8403f557d361b5060be1d6c2d381989a56582f189ccc01db7e6fa7c0c9183498", "bytes": 4904, "duration": 0.8499999999999943, "listening_verified": false}, "awareness": {"audio": "audio/eudic/awareness-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXdhcmVuZXNz", "source": "https://dict.eudic.net/dicts/en/awareness", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ə'weənəs/", "bytes": 7085, "sha256": "fd55a1b19e5c6f7408ef6b104e531eefbe22ef04b6dce17685855f800013f253", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "rule of thumb": {"audio": "https://upload.wikimedia.org/wikipedia/commons/e/e6/En-au-rule_of_thumb.ogg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original", "source": "https://commons.wikimedia.org/wiki/File%3AEn-au-rule_of_thumb.ogg", "license": {"name": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0"}, "dictionary": "https://en.wiktionary.org/wiki/rule%20of%20thumb", "accent": "other English accent", "artist": "Commander Keane", "description": "Pronunciation in English of \"rule of thumb\". Male, Australian accent."}, "psychological": {"audio": "audio/eudic/psychological-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/psychological", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˌsaɪkə'lɒdʒɪkl/", "human_evidence": "Native Eudic dictionary British pronunciation button cmd://Speak/_uk_/psychological; same App playback method as user-approved utility sample. No TTS generated by document.", "capture_method": "ScreenCaptureKit audio restricted to com.eusoft.freeeudic; no microphone; silence trimmed only, original speed", "sha256": "a1260047d79d93d150975dfb6cb3d89f566dbf7f1501d837e179acea0db30e41", "bytes": 8828, "duration": 1.1299999999999955, "listening_verified": false}, "astounding": {"audio": "audio/eudic/astounding-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYXN0b3VuZGluZw%3D%3D", "source": "https://dict.eudic.net/dicts/en/astounding", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/ə'staʊndɪŋ/", "bytes": 7712, "sha256": "67cd2dba3a2ff6ba094d0a57f5d4c6d6077d86a912766810c00ed8fb8c2ef555", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "algorithm": {"audio": "audio/eudic/algorithm-uk.mp3", "remote_audio": "https://api.frdic.com/api/v2/speech/speakweb?langid=en&voicename=en_uk_male&txt=QYNYWxnb3JpdGht", "source": "https://dict.eudic.net/dicts/en/algorithm", "accent": "UK", "artist": "欧路词典（词条页面标注“真人发音”）", "recording_kind": "dictionary_recording", "human_evidence": "Logged-in UI: British 真人发音 button; decoded spoken form exactly matches text.", "eudic_ipa": "/'ælɡərɪðəm/", "bytes": 7294, "sha256": "c47286e7559a6fc763d40c554d8371f6ab8bdc7517d1d42ced8a4f02a1c34f02", "format": "Audio file with ID3 version 2.4.0, contains: MPEG ADTS, layer III, v1, 48 kbps, 44.1 kHz, Monaural"}, "mind-blowing": {"audio": "audio/eudic/mind-blowing-app-uk.mp3", "source": "https://dict.eudic.net/dicts/en/mind-blowing", "accent": "UK", "artist": "Eudic App · British dictionary playback", "eudic_ipa": "/ˈmaɪnd bləʊɪŋ/", "human_evidence": "Native Eudic UK dictionary button cmd://Speak/_uk_/mind-blowing; App recording method authorized by user; no document TTS.", "capture_method": "App-only audio; no microphone; silence trimmed; normal speed", "sha256": "6191cf3a49ff68cea61c5cd7ef835e61b3479c58ae4b2096d4c8d51ec5cbb481", "bytes": 14822, "listening_verified": false}};
 const unavailable={};
 const status=document.getElementById('pronunciation-status');
 let active=null;
 function word(el){const c=el.cloneNode(true);c.querySelectorAll('rt,.vocab-note').forEach(n=>n.remove());return c.textContent.trim();}
 function link(text,url){const a=document.createElement('a');a.textContent=text;a.href=url;a.target='_blank';a.rel='noopener noreferrer';status.appendChild(a);}
 function show(text,entry){
  status.replaceChildren(document.createTextNode(text));
  if(entry&&entry.artist){status.append(' · Voice: '+entry.artist);}
  if(entry&&entry.source){status.append(' · ');link('Recording source',entry.source);}
  if(entry&&entry.license&&entry.license.url){status.append(' · ');link(entry.license.name,entry.license.url);}
 }
 function play(el){
  const text=word(el),key=text.toLowerCase(),entry=recordings[key];
  if(active){active.pause();active=null;}
  if(!entry||!entry.audio){
   show(unavailable[key]||('暂无真人录音：'+text+'。此处不会播放机器音，也不会跳转其他网站。'));return;
  }
  active=new Audio(entry.audio);const clip=active;clip.playbackRate=1;
  show('Loading recorded pronunciation: '+text+' ('+entry.accent+').',entry);
  clip.onplaying=()=>{if(active===clip)show('Recorded pronunciation: '+text+' ('+entry.accent+').',entry);};
  clip.onended=()=>{if(active===clip)show('Click to replay: '+text+'.',entry);};
  const fail=()=>{if(active===clip)show('真人录音暂时加载失败，请稍后重试。',entry);};
  clip.onerror=fail;clip.play().catch(fail);
 }
 document.querySelectorAll('.study-ipa,.study-phrase').forEach(el=>{
  el.tabIndex=0;el.setAttribute('role','button');const text=word(el),entry=recordings[text.toLowerCase()];
  el.title=entry&&entry.audio?'Play recorded pronunciation ('+entry.accent+')':'暂无真人录音';
  el.setAttribute('aria-label',el.title+': '+text);
  el.dataset.audioAvailable=entry&&entry.audio?'true':'false';
  el.addEventListener('click',()=>play(el));
  el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();play(el);}});
 });
})();

(()=>{
 const pane=document.getElementById('follow-transcript'),cues=[...pane.querySelectorAll('.follow-cue')];
 const status=document.getElementById('follow-status'),button=document.getElementById('resume-follow'),offset=document.getElementById('sync-offset');
 const words=[...pane.querySelectorAll('.spoken-word')];let wordIndex=-1; 
 let player,ready=false,follow=true;
 const format=t=>{t=Math.max(0,Math.floor(t));return (t>=3600?Math.floor(t/3600)+':':'')+String(Math.floor(t/60)%60).padStart(2,'0')+':'+String(t%60).padStart(2,'0');};
 let browseTimer=0,browsing=false,scrollFrame=0;
 function stopMotion(){
  if(scrollFrame)cancelAnimationFrame(scrollFrame);
  scrollFrame=0;
 }
 function setFollow(on){
  clearTimeout(browseTimer);browsing=false;stopMotion();
  follow=on;button.textContent=untimed?'无时间轴':on?'自动跟随':'恢复跟随';
  button.classList.toggle('primary',on&&!untimed);
  button.setAttribute('aria-pressed',String(on&&!untimed));
  button.title=on?'点击暂停自动滚动':'回到当前朗读位置并继续跟随';
 }
 function readingBusy(){
  return !!document.querySelector('#caption-editor[open],#eudic-selection-card:not([hidden]),.tools-expanded #speaker-tools:not([hidden]) :focus')||
    !!document.getSelection()?.toString();
 }
 function browse(){
  if(untimed||(!follow&&!browsing))return;
  setFollow(false);browsing=true;
  button.textContent='回到当前';button.title='翻阅结束后自动跟随，点击立即返回';
  function resume(){
   if(!browsing)return;
   if(readingBusy()||remoteState!==1||!ready||transcriptHidden||document.hidden){
    browseTimer=setTimeout(resume,500);return;
   }
   setFollow(true);update(true);
  }
  browseTimer=setTimeout(resume,3800);
 }
 // Keep the original nodes and their event listeners. A dictionary phrase and
 // its annotation move as one unit, even if the phrase spans several words.
 // Match the exact closing remarks, not a fixed timestamp. Preserve every
 // source offset and fall back to ordinary segmentation on edited captions.
 function closingPlan(tokens){
  const text=tokens.join(' ').toLowerCase().replace(/’/g,"'").replace(/[.,?!]/g,'');
  const passages=[
   "what's worked for me personally/i don't care what your religion is/your culture is/i don't care where you are from/anywhere in the world/people want to deal with people who are real/keep it real",
   "your word is the only thing you have in this world/all this could be gone tomorrow/but i would make it back/because of my honor/my values/my morals|so if you give your word on something/you follow through/you just keep your word/and do clean business/and people will flock to you/because everyone wants to deal with winners/nobody wants to deal with a shady guy or a loser/everybody wants to deal with the best/and work hard at it",
   "what is that telling you/i'm leaving 12 1:00 in the morning/what you put into it/you're going to get out of it|when you see that gymnast/and you see that gymnast doing five flips in the air/coming down/they practice/they live it/they breathe it/and i think what also helps me is|it's not a job/it's a passion/i love what i do/and that makes the world of a difference/if you're going to get up every morning/and regret where you got to go/and what you got to do/you're not going to be good at it|you know a guy told me one time/he said/look at that massive ocean/look at the pacific ocean/it's massive/and now you're a little boat/out in that ocean/and all that water out there can kill you/but it doesn't|it's only the water that you let in/that will take you down/so you just don't let it in/and if it does get in/get rid of it",
   "you've heard the expression/it's like the boxer/you know/what do you do with that towel/you can wipe off the sweat/and keep going/or you can throw the towel in/you wipe it off/and you just keep going|and stay true to the people around you/and stay true to the people/you do business with",
   "amazing interview man/seriously thank you so much/i appreciate that",
   "man peter marco dropped nothing but absolute heat/one of the most successful business owners/in all of beverly hills/gave some great game/for all the entrepreneurs out there/one of my favorites i've ever done/shout out to peter marco/let's go get this next one",
   "excuse me sir/quick question for you man/what do you do for a living right now"
  ];
  for(const passage of passages){
   if(text!==passage.replace(/[|/]/g,' '))continue;
   const cuts=new Set(),pages=new Set();let n=0;
   for(const page of passage.split('|')){
    for(const phrase of page.split('/')){n+=phrase.split(' ').length;cuts.add(n);}
    pages.add(n);
   }
   return {cuts,pages,offset:0};
  }
  return null;
 }
 const simultaneous=new WeakMap();
 // The short reply overlaps the host. It has no independent source tokens,
 // so the primary playback index must keep following the host.
 function showReply(){
  const host=Array.from(pane.querySelectorAll('section[data-voice="A"]')).find(el=>
   /^amazing interview man seriously thank you so much i appreciate that$/i.test(el.querySelector('p').textContent.trim().replace(/[.,!?]/g,'')));
  if(!host||host.querySelector('small')||host.nextElementSibling?.dataset.voice!=='A'||!/^man peter marco dropped/i.test(host.nextElementSibling.querySelector('p')?.textContent.trim()||''))return;
  const cue=Array.from(host.querySelectorAll('.sense-chunk')).find(el=>/thank you so much/i.test(el.textContent));
  const thank=Array.from(cue?.querySelectorAll('.spoken-word')||[]).find(el=>/^thank$/i.test(el.textContent.trim()));
  if(!thank||Math.abs(+thank.dataset.wordTime-487)>4)return;
  const t=+thank.dataset.wordTime;
  const card=document.createElement('section'),header=document.createElement('h3'),p=document.createElement('p');
  card.className='dialogue-turn follow-cue';card.dataset.voice=card.dataset.speaker='B';card.dataset.role='unknown';card.dataset.time=String(t);
  const badge=document.createElement('span'),jump=document.createElement('a'),info=document.createElement('small');
  badge.className='speaker-badge';badge.textContent='B';jump.href='#';jump.textContent=format(t);
  jump.onclick=e=>{e.preventDefault();player.seekTo(t);setFollow(true);};
  info.textContent='与 A 同时说 · 原声补录';
  const reply=document.createElement('span');reply.className='sense-chunk sense-1';reply.textContent='Thank you.';
  header.append(badge,jump,info);p.append(reply);card.append(header,p);host.after(card);
  simultaneous.set(cue,reply);
 }

 // Move existing spans, keeping dictionary listeners and every source index.
 function paginate(p,breaks){
  if(!breaks.size)return;
  const original=p.parentElement,header=original.querySelector('h3');
  const chunks=Array.from(p.children);
  let section=original,dest=p;
  chunks.forEach((chunk,i)=>{
   if(breaks.has(i)){
    const next=original.cloneNode(false),h=header.cloneNode(true);
    const first=chunk.querySelector('.spoken-word');
    const anchor=h.querySelector('a');
    h.id=header.id+'-part-'+i;
    if(anchor&&first?.dataset.wordTime!=null){
     const t=Number(first.dataset.wordTime);
     next.dataset.time=String(t);anchor.textContent=format(t);
     anchor.onclick=e=>{e.preventDefault();player.seekTo(t);setFollow(true);};
    }
    dest=p.cloneNode(false);next.append(h,dest);section.after(next);section=next;
   }
   if(dest!==p)dest.append(chunk);
  });
 }
 function paintParagraph(p,colour,plan){
  const tokens=[],protectedRanges=[],units=[];
  function push(node,label,mark){
   const parts=label.trim().split(/\s+/).filter(Boolean);
   const start=tokens.length;
   if(parts.length===1&&start&&/^[,.!?;:…“”’"。？！、，：；]+$/u.test(parts[0])){
    tokens[start-1]+=parts[0]; parts.length=0;
   }
   if(parts.length>1)protectedRanges.push([start,start+parts.length]);
   tokens.push(...parts);
   units.push({node,index:parts.length?start:tokens.length-1,mark});
  }
  function parse(node,mark=null){
   if(node.nodeType===3){
    for(const part of node.data.match(/\S+|\s+/gu)||[])push(document.createTextNode(part),part,mark);
   }else if(node.nodeType!==1||node.matches('strong,button,a,[data-chm-seek]')){
    units.push({node,index:-1});
   }else if(node.tagName==='MARK'||node.classList.contains('quote-band')){
    for(const child of node.childNodes)parse(child,node);
   }else if(node.matches('.vocab-note,rt')){
    push(node,'',mark);
   }else{
    const text=node.tagName==='RUBY'?[...node.childNodes].filter(n=>n.nodeName!=='RT').map(n=>n.textContent).join(''):node.textContent;
    push(node,text,mark);
   }
  }
  for(const n of p.childNodes)parse(n);
  if(!tokens.length)return colour;
  const flow=p.parentElement.dataset.flow==='en';
  if(!plan&&flow&&videoId==='xe3GmH-mBQI'&&!protectedRanges.length){
   plan=closingPlan(tokens);
  }
  const ranges=pane.classList.contains("drill")?[[0,tokens.length]]:
   plan?YTStudyChunks.reviewedRanges(plan,tokens.length,protectedRanges):YTStudyChunks.split(tokens,protectedRanges,flow||!p.parentElement.matches('.dialogue-turn'));
  const breaks=flow?YTStudyChunks.cards(tokens,ranges,!!plan):null;
  const frag=document.createDocumentFragment();
  let ri=-1,chunk=null,mark=null,copy=null;
  for(const u of units){
   if(u.index<0){frag.append(u.node);continue;}
   if(ri<0||u.index>=ranges[ri][1]){
    ri++;
    chunk=document.createElement('span');
    chunk.className='sense-chunk sense-'+colour;
    colour=(colour+1)%3;
    frag.append(chunk);mark=null;
   }
   if(u.mark!==mark){
    mark=u.mark;
    if(mark){copy=mark.cloneNode(false);chunk.append(copy);}
   }
   (mark?copy:chunk).append(u.node);
  }
  // Preserve one natural word space between colours. Move it only after
  // pagination so the next card never loses its inline separators.
  const chunks=Array.from(frag.children);
  p.replaceChildren(frag);
  if(breaks)paginate(p,breaks);
  for(const el of chunks){
   const space=el.lastChild;
   if(space?.nodeType===3&&el.classList.contains('sense-chunk')&&/^\s+$/.test(space.data))el.after(space);
  }
  return colour;
 }
 let timed=[],starts=[],untimed=false,nativeTranscript=false;
 let activeChunk=null,activeReply=null;
 // Keep the source clock intact for editing, looping and voice analysis.
 // Only coarse word transitions get a little display time. Work backwards
 // so a short word can borrow space from its neighbour without accumulating
 // any delay or pushing a precise timestamp out of place.
 function paceEstimates(){
  for(let i=timed.length-1;i>0;i--){
   const w=timed[i],prev=timed[i-1],t=starts[i];
   if(!w.estimated||!prev.estimated||words[w.index].dataset.estimated==='cue'||!w.chunk||!prev.chunk||
      words[w.index].dataset.nonSpeech||words[prev.index].dataset.nonSpeech||
      t<=starts[i-1]||t-starts[i-1]>1.4||Number.isFinite(prev.end))continue;
   const next=starts[i+1]??Infinity;
   const end=Number.isFinite(w.end)?w.end:Infinity;
   const room=Math.min(end,next+(timed[i+1]?.wait||0))-t-.18;
   const limit=Math.min(.32,(Math.min(next,end)-t)*.78,room);
   if(limit<=0)continue;
   const sentence=/[.!?。！？]["”’')]*$/u.test(words[prev.index].textContent.trim());
   w.limit=limit;
   w.wait=Math.min(sentence ? .20 : .16,limit);
  }
 }
 let previousCaption='',cueWord=-1,ccBias=0,ccSeen=-1,lastCursor=-1,seekFrame=false,quietSince=null;
 const cleanToken=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 function resetCaption(){
  previousCaption='';cueWord=-1;ccBias=0;ccSeen=-1;lastCursor=-1;seekFrame=false;quietSince=null;
 }
 function locateCaption(tokens,time){
  let best=-1;
  if(tokens.length<3||tokens.some(t=>!t))return -1;
  for(let i=Math.max(tokens.length-1,afterTime(time-2.2));i<starts.length&&starts[i]<=time+2.2;i++){
   if(!timed[i].estimated||!timed[i].chunk)continue;
   if(!tokens.every((s,j)=>cleanToken(words[timed[i-tokens.length+j+1].index].textContent)===s))continue;
   if(best>=0)return -1;
   best=i;
  }
  return best;
 }
 function syncCaption(data){
  if(!nativeTranscript||data.ad){resetCaption();seekFrame=!!data.ad;return;}
  const jump=data.seeking||data.time<remoteTime-.025||data.time-remoteTime>.7;
  if(jump)resetCaption();
  else if(data.paused&&data.time===remoteTime)return;
  seekFrame=!!data.seeking;
  cueWord=-1;
  if(Number(offset.value))return;
  quietSince=Number.isFinite(data.quietSince)?data.quietSince:null;
  const track=data.wordCue;
  if(track&&typeof track.text==='string'&&Number.isFinite(track.start)&&
     track.start<=data.time&&data.time-track.start<1.1){
   const tokens=track.text.trim().split(/\s+/).slice(-4).map(cleanToken);
   const n=locateCaption(tokens,track.start);
   if(n>=0){
    cueWord=n;previousCaption='';ccBias=0;ccSeen=-1;
    return;
   }
  }
  if(jump||data.paused||data.time<remoteTime)return;
  const raw=data.caption||'';
  if(raw===previousCaption)return;
  const tail=s=>s.trim().split(/\s+/).slice(-7).map(cleanToken).filter(Boolean);
  const before=tail(previousCaption),after=tail(raw);
  previousCaption=raw;
  if(before.length<2||after.length<3)return;
  let match=-1;
  for(const size of [1,2]){
   const keep=Math.min(4,before.length,after.length-size);
   if(keep<(size===1?2:4)||!before.slice(-keep).every((w,i)=>w===after[after.length-size-keep+i]))continue;
   for(let n=Math.min(5,after.length);n>=3&&match<0;n--)match=locateCaption(after.slice(-n),data.time);
   if(match>=0)break;
  }
  // YouTube often paints the end of a phrase before it is spoken. A
  // growing line is only a weak hint, never a command to jump to its tail.
  if(match<0||Math.abs(starts[match]-data.time)>.8)return;
  if(data.time-ccSeen>1)ccBias=0;
  ccBias=.7*ccBias+.3*Math.max(-.05,Math.min(.05,starts[match]-data.time));
  ccSeen=data.time;
 }
 function cursorFor(time){
  let cursor=afterTime(time);
  const w=timed[cursor-1];
  if(!nativeTranscript||!w?.estimated)return lastCursor=cursor;
  const manual=!!Number(offset.value);
  if(!manual&&cueWord>=0)return lastCursor=cueWord+1;
  if(!seekFrame&&w.wait){
   const start=starts[cursor-1];
   const bias=manual?0:ccBias*Math.max(0,1-(time-ccSeen));
   let wait=Math.max(0,Math.min(w.limit,w.wait-bias));
   if(!manual&&quietSince!=null&&quietSince<=start+wait&&time-quietSince<.8)
    wait=w.limit;
   if(time<start+wait)cursor--;
  }
  // A paused frame, a reflow or the end of a cue cannot rewind a highlight.
  // Actual backward seeks clear this latch before doing the time lookup.
  if(cursor<lastCursor&&timed[lastCursor-1]?.estimated&&starts[lastCursor-1]-time<2.3)
   cursor=lastCursor;
  return lastCursor=cursor;
 }
 function afterTime(t){
  let lo=0,hi=starts.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(starts[mid]<=t)lo=mid+1;else hi=mid;}
  return lo;
 }
 // The same sense group can span several lines and caption timestamps.
 // Its wrapper stays highlighted until the next group starts.
 function activate(chunk){
  if(chunk===activeChunk)return false;
  const previous=activeChunk?.closest('p'),paragraph=chunk?.closest('p');
  activeChunk?.classList.remove('current-chunk');
  activeChunk?.removeAttribute('aria-current');
  activeChunk=chunk;
  activeChunk?.classList.add('current-chunk');
  activeChunk?.setAttribute('aria-current','true');
  if(previous!==paragraph){
   previous?.classList.remove('reading-now');
   paragraph?.classList.add('reading-now');
  }
  const reply=simultaneous.get(chunk);
  if(reply!==activeReply){
   activeReply?.classList.remove('is-overlapping');
   activeReply=reply;
   activeReply?.classList.add('is-overlapping');
  }
  return true;
 }
 // Local notes for an edited interview. Only use these when both the video
 // and its native caption phrases match. Index raw words before filtering.
 function interviewReview(rows,id){
  const turns=[],overlaps=[];
  if(id!=='dtzW1sokFkc'||!rows.length||rows.some(r=>r.untimed||r.speaker||r.lesson))
   return {rows,turns,overlaps};
  const stream=[],lines=[];
  const norm=w=>w.toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9']/g,'');
  const info=dialogue.expand(rows,{},'').reduce((a,r)=>{
   const x=a[r._row]??={begin:r.time};x.end=r.time+r._duration;return a;
  },[]);
  let offset=0;
  rows.forEach((row,i)=>{
   const words=dialogue.tokens(row.text),{begin,end}=info[i];
   lines.push({offset,size:words.length,begin,end});
   words.forEach((word,j)=>{
    if(!/^\[(music|applause|laughter)\]$/i.test(word)&&norm(word)){
     stream.push({text:norm(word),at:offset+j,boundary:!offset&&!j||/[.!?]["”]?$/u.test(j?words[j-1]:rows[i-1]?.text||""),time:begin+(end-begin)*j/words.length});
    }
   });
   offset+=words.length;
  });
  function find(time,phrase){
   const words=phrase.split(' ').map(norm);
   const matches=stream.filter((w,i)=>Math.abs(w.time-time)<9&&w.text===words[0]&&
     words.every((x,j)=>stream[i+j]?.text===x));
   return matches.length===1?matches[0]:null;
  }
  // Contextual anchors stop a relative clause or a follow-up in the same
  // question from creating a false new voice. Missing boundaries break a run.
  const context=[
   [0,'B',"i'm not really concerned"],[34,'A','so tell me about that ambition'],
   [42,'B','keep going i mean'],[56,'A','what were you accidentally'],
   [62,'B','i was very disciplined'],[78,'A','talk to me about the discipline'],
   [88,'B','well i used to stream'],[91,'A','every day for how long'],
   [93,'B','at least six times a week at least'],
   [97,'A','and how many hours is this'],[98,'B','about 3 to 4 hours'],
   [103,'A','give me the rules'],[112,'B',"it's like content is king"],
   [151,'A','where did you get the ability'],[155,'B','i was just that type'],
   [183,'A','so what do you think it is'],[190,'B','i really just follow myself'],
   [228,'A','what do you still aspire'],[232,null,null],
   [269,'B','especially streaming is becoming'],[305,'A','or did you do a load'],[310,'B','it takes mistakes mhm'],[311,'A','mhm it takes mistakes'],
   [312,'B','it takes mistakes like you'],[314,'A','have you have you made'],
   [317,'B','yeah of course i made'],[319,'A','how do you think about those'],
   [321,'B','i mean i started this'],[359,'A','you think the success'],
   [368,'B','m not really because'],[456,'A',"it's it's very smart"],
   [527,'B','i freestyle it but i do'],[538,null,null],
   [554,'A','like how focused are you on going'],[568,'B','i freestyle it but i do'],
   [573,'A','i want to talk to you about what'],[601,'B','deeply in love with it'],
   [620,'A','and what did you do'],[630,'B','expected moments is what makes'],
   [647,'A',"yeah you're like in the moment"],[648,'B','yeah so but but how'],
   [649,'A','so but but how much'],[679,'B',"i've been using the same formula"],
   [685,'A','i looked at those scenes'],[711,'B',"listen i've been to so"],
   [713,'A',"you've obviously built this business"],
   [729,'B','yeah is there a difference'],[730,'A','is there a difference in your mind'],
   [732,'B',"see it's not cuz i started"],[743,'A','but at some point there is'],
   [754,'B',"i don't never really think about it"],[770,'A','mhm i enjoy it'],
   [771,'B','i enjoy it the type'],[772,'A','the type of business that really'],
   [787,'B',"i don't really stream as much"],[799,'A','what have you learned what do'],
   [805,'B',"i've been dealing with money"],[846,'A',"operationalize it and it's very clear"],
   [866,'B','i mean well first i builded'],[872,'A','tell me what that looks like'],
   [874,'B',"it's good to have on your side"],[882,null,null],
   [893,'A','like what does it actually take'],[897,'B','well a script and visualize'],
   [931,'A','first of all i 100 know'],[946,null,null]
  ];
  let previous=null;
  for(const [time,speaker,phrase] of context){
   const word=phrase?find(time,phrase):stream.find(w=>w.time>=time&&w.boundary);
   if(!word||word.at<=(turns.at(-1)?.at??-1)){
    if(previous){
     const stop=stream.find(w=>w.time>=time-1&&w.at>previous.at&&w.boundary);
     if(stop)turns.push({at:stop.at});
    }
    previous=null;continue;
   }
   if(!speaker){
    if(previous)turns.push({at:word.at});
    previous=null;continue;
   }
   turns.push({at:word.at,speaker,basis:time>=88&&time<=103?'listened':'text_inference'});
   previous=word;
  }
  if(previous)turns.push({at:offset});
  // Calibrated to the spoken exchanges only, never move an imported clock.
  // The two repeats of "six times" and "3 to 4" are the same voice.
  const segment=[
   [84.15,"if you're streaming"],[85.22,'three or four times'],[87.05,'talk to me about the work'],
   [88.37,'well i used to stream'],[91.76,'every day for how long'],
   [92.32,'for how long a day'],[93.36,'at least six times a week at least'],
   [94.78,'at least six times a week you'],[96.08,'you could take one day off'],
   [97.08,'and how many hours is this'],[98.34,'about 3 to 4 hours'],
   [100.02,'3 to 4 hours four'],[100.82,'four to five sometimes'],
   [101.49,'sometimes six sometimes seven'],[103.02,'give me the rules'],
   [104.05,'like the things that'],[105.48,'this is a nonnegotiable'],
   [106.77,'this is what you have'],[109.10,'to be me to be']
  ].map(([time,phrase])=>({time,word:find(time,phrase)}));
  const core=segment.filter(k=>k.time>=88&&k.time<=103.02);
  const usable=({word,time})=>word&&Math.abs(word.time-time)<4.5;
  if(!core.every(usable))return {rows,turns,overlaps};
  const points=segment.filter(usable);
  const lineOf=({word})=>lines.findIndex(l=>word.at<l.offset+l.size);
  // A caption can include the end of the previous sentence. Drop a
  // conflicting optional outer time, keeping the checked internal turns.
  while(points[0].time<88){
   const left=lines[lineOf(points[0])];
   if(points[0].word.at===left.offset||left.begin<points[0].time)break;
   points.shift();
  }
  while(points.at(-1).time>103.02&&lines[lineOf(points.at(-1))].end<=points.at(-1).time)points.pop();
  const first=points[0].word.at,from=lineOf(points[0]),to=lineOf(points.at(-1));
  if(rows.slice(from,to+1).some(r=>!r._estimated||r._ms||r.endMs!=null))return {rows,turns,overlaps};
  const knots=points.map(({time,word})=>[word.at,time]);
  const left=lines[from],right=lines[to];
  if(left.offset<first)knots.unshift([left.offset,left.begin]);
  knots.push([right.offset+right.size,right.end]);
  if(knots.some(([idx,t],i)=>i&&(t<=knots[i-1][1]||idx<=knots[i-1][0])))return {rows,turns,overlaps};
  const times=[];
  for(let i=1;i<knots.length;i++){
   const [start,t]=knots[i-1],[stop,u]=knots[i];
   for(let j=start;j<stop;j++)times[j]=Math.round(1000*(t+(u-t)*(j-start)/(stop-start)));
  }
  times[knots.at(-1)[0]]=Math.round(1000*right.end);
  const calibrated=rows.map((r,i)=>{
   if(i<from||i>to)return r;
   const {offset,size}=lines[i];
   const ms=times.slice(offset,offset+size);
   return {...r,_estimated:false,time:ms[0]/1000,_ms:ms,endMs:times[offset+size]};
  });
  if(points.some(p=>p.time===87.05))overlaps.push({start:86.6,end:87.32,anchor:87.05,voice:'B',text:'Whoa.'});
  overlaps.push(
                {start:92.10,end:92.68,anchor:91.76,voice:'B',text:'Every day.'});
  return {rows:calibrated,turns,overlaps};
 }
 let replies=[];
 function addReplies(){
  for(const reply of replies){
   const anchor=words.find(w=>Math.abs(Number(w.dataset.wordTime)-reply.anchor)<.01);
   const section=anchor?.closest('.dialogue-turn');
   if(!section||section.dataset.voice!=='A'||section.hasAttribute('data-manual'))continue;
   const note=document.createElement('div'),jump=document.createElement('a'),text=document.createElement('span');
   note.className='overlap-note';note.dataset.voice=reply.voice;
   jump.href='#';jump.textContent=reply.voice+' · 同时说 '+format(reply.start);
   jump.onclick=e=>{e.preventDefault();setFollow(true);player.seekTo(reply.start);};
   text.textContent=reply.text;note.append(jump,text);section.append(note);reply.node=note;
  }
 }
 function showReplies(t){
  for(const {node,start,end} of replies)node?.classList.toggle('is-overlapping',t>=start&&t<end);
 }
 // A streamed recognition result ends at an arbitrary word. Let the rest of
 // the phrase flow on, keeping its independent jump target and its source.
 function joinLiveEdges(){
  for(const tail of pane.querySelectorAll('[data-live-edge]')){
   const head=tail.previousElementSibling;
   if(head?.dataset.origin!=='audio'||!head.dataset.voice||
      (tail.dataset.voice&&tail.dataset.voice!==head.dataset.voice))continue;
   const body=head.querySelector('p'),more=tail.querySelector('p'),jump=tail.querySelector('h3 a');
   if(!body||!more||!jump||body.querySelectorAll('.spoken-word').length+
      more.querySelectorAll('.spoken-word').length>104)continue;
   const stamp=jump.textContent;
   jump.classList.add('pending-jump');
   jump.textContent=stamp+(tail.dataset.voice?' 起暂分':' 起待听');
   jump.title='跳到 '+stamp+'，这部分还未根据原声确认';
   head.querySelector('h3').append(jump);
   for(const piece of more.querySelectorAll('.sense-chunk'))piece.classList.add('pending-speech');
   if(!/\s$/.test(body.textContent))body.append(' ');
   body.append(...more.childNodes);
   tail.remove();
  }
 }
 function indexTranscript(plan=null,prebuilt=false){
  activate(null);resetCaption();
  let colour=0;
  if(!prebuilt)for(const p of pane.querySelectorAll('.follow-cue p,.chm-page p'))colour=paintParagraph(p,colour,plan);
  if(!plan&&!replies.length)joinLiveEdges();
  if(videoId==='xe3GmH-mBQI'&&!untimed)showReply();
  if(replies.length)addReplies();
  cues.length=0;for(const section of pane.querySelectorAll(".follow-cue"))cues.push(section);
  timed=[];starts=[];wordIndex=-1;
  if(!untimed){
   for(let i=0;i<words.length;i++){
    const w=words[i],t=Number(w.dataset.wordTime);
    if(!Number.isFinite(t))continue;
    const chunk=w.closest('.sense-chunk');
    if(!chunk)continue;
    const start=Math.max(t,starts.at(-1)??0);
    starts.push(start);
    const inlineEffect=w.dataset.nonSpeech&&nativeTranscript&&
     words[i-1]?.closest('p')===w.closest('p')&&words[i+1]?.closest('p')===w.closest('p')&&
     !words[i-1]?.dataset.nonSpeech&&!words[i+1]?.dataset.nonSpeech;
    timed.push({index:i,chunk:w.dataset.nonSpeech&&!inlineEffect?null:chunk,end:Number(w.dataset.speechEnd),estimated:!!w.dataset.estimated});
   }
  }
  if(nativeTranscript)paceEstimates();
  update(true);
 }
 const colourButton=document.getElementById('toggle-chunks');
 function colours(on){
  pane.classList.toggle('chunks-plain',!on);
  colourButton.setAttribute('aria-pressed',String(on));
  colourButton.textContent=on?'分色':'素文';
  colourButton.title=on?'切换为素文，保留当前句块高亮':'恢复意群分色';
 }
 colours(localStorage.getItem('study-colours')!=='off');
 colourButton.onclick=()=>{
  const on=pane.classList.contains('chunks-plain');colours(on);
  localStorage.setItem('study-colours',on?'on':'off');update(true);
 };
 const pair=document.getElementById('reading-pair');
 const applyPair=()=>{document.documentElement.dataset.pair=pair.value;};
 try{pair.value=localStorage.getItem('study-voice-pair')||'orchid';}catch{}
 if(!pair.value)pair.value='orchid';
 applyPair();
 pair.onchange=()=>{applyPair();try{localStorage.setItem('study-voice-pair',pair.value);}catch{}};
 function followCurrent(target=activeChunk,animate=false){
  if(!follow||!target||transcriptHidden||!pane.clientHeight)return;
  pane.classList.add('center-follow');
  const view=pane.getBoundingClientRect(),r=target.getBoundingClientRect();
  const delta=r.top+r.height/2-(view.top+pane.clientTop+pane.clientHeight*.43);
  stopMotion();
  if(Math.abs(delta)<.55)return;
  if(!animate||remoteState!==1||Math.abs(delta)>pane.clientHeight*.25||
     !window.matchMedia||window.matchMedia('(prefers-reduced-motion: reduce)').matches){
   pane.scrollTop+=delta;return;
  }
  const from=pane.scrollTop,start=performance.now();
  const draw=now=>{
   if(!follow)return;
   const u=Math.max(0,Math.min(1,(now-start)/220));
   pane.scrollTop=from+delta*u*u*(3-2*u);
   scrollFrame=u<1?requestAnimationFrame(draw):0;
  };
  scrollFrame=requestAnimationFrame(draw);
 }
 let chmTranscriptLoaded=false;
 function update(force=false){
  if(!ready)return;
  const time=player.getCurrentTime();
  if(loopOn&&player.getPlayerState()===1&&(time>=loopB||time<loopA-.5)){player.seekTo(loopA,true);return;}
  const clock=document.getElementById('play-clock'),display=format(time);
  if(clock.textContent!==display)clock.textContent=display;
  const t=time+Number(offset.value||0);
  if(replies.length)showReplies(t);
  const lo=cursorFor(t);
  const hit=timed[lo-1],wi=hit?.index??-1;
  const end=Number.isFinite(hit?.end)?hit.end:starts[lo-1]+.60;
  const drill=pane.classList.contains("drill");
  const silent=!hit||(Number.isFinite(hit.end)&&t>end+.12)||((starts[lo]??Infinity)-end>1.4&&t>end+.36);
  const moved=wordIndex!==wi;
  wordIndex=wi;
  const current=silent?null:hit?.chunk??null;
  // Editing still needs the word index. Playback only moves between groups,
  // including after a seek or when speaker detection rebuilds the wrappers.
  if(!force&&current===activeChunk&&!(drill&&silent&&moved))return;
  const changed=activate(current);
  if(drill&&silent){if(force||moved)followCurrent(hit?.chunk||timed[0]?.chunk);}
  else if(current)followCurrent(current,!force&&changed);
  else if(force)followCurrent(timed[lo]?.chunk||hit?.chunk);
 }
 document.getElementById('toggle-play').onclick=()=>{if(!ready)return;player.getPlayerState()===1?player.pauseVideo():player.playVideo();};
 button.onclick=()=>{setFollow(!follow);if(follow)update(true);};
 document.getElementById('jump-current').onclick=()=>{setFollow(true);update(true);};
 offset.onchange=()=>{
  resetCaption();
  offset.value=String(Math.round(Math.max(-120,Math.min(120,Number(offset.value)||0))*10)/10);
  try{localStorage.setItem('study-offset-'+videoId,offset.value);}catch{}displayOffset();update(true);
 };
 for(const [id,step] of [['lead-up',.1],['lead-down',-.1],['lead-reset',0]]){
  document.getElementById(id).onclick=()=>{offset.value=String(step?Number(offset.value)+step:0);offset.onchange();};
 }
 window.addEventListener('study-gloss-change',()=>{setFollow(true);update(true);});
 window.addEventListener('resize',()=>{update(true);});
 if(typeof ResizeObserver==='function')new ResizeObserver(()=>update(true)).observe(pane);
 document.fonts?.addEventListener('loadingdone',()=>update(true));
 pane.addEventListener('wheel',browse,{passive:true});
 pane.addEventListener('touchmove',browse,{passive:true});
 pane.querySelectorAll('h3[id^="t-"] a').forEach(link=>link.addEventListener('click',event=>{if(!ready)return;event.preventDefault();const section=link.closest('.follow-cue');player.seekTo(Number(section.dataset.time),true);setFollow(true);update(true);}));
 // Study controls use video seconds; caption offset never changes saved positions.
 const byId=id=>document.getElementById(id),loopLabel=byId('loop-range');
 let loopA=null,loopB=null,loopOn=false,transcriptHidden=false,marks=[];
 const storageKey='youtube-study-marks-'+new URLSearchParams(location.search).get('v');
 try{const saved=JSON.parse(localStorage.getItem(storageKey)||'[]');if(Array.isArray(saved))marks=[...new Set(saved.filter(t=>Number.isFinite(t)&&t>=0))].sort((a,b)=>a-b);}catch(e){}
 function tell(message){byId('study-feedback').textContent=message;}
 function saveMarks(){try{localStorage.setItem(storageKey,JSON.stringify(marks));tell('标记已保存在当前浏览器。');}catch(e){tell('浏览器无法保存；本次标记仅在当前页面保留。');}}
 function renderMarks(){
  const list=byId('listening-marks');list.replaceChildren();
  byId('mark-count').textContent=String(marks.length);
  for(const time of marks){
   const row=document.createElement('span'),jump=document.createElement('button'),remove=document.createElement('button');
   row.className='saved-mark';jump.textContent='↶ '+format(time);jump.title='从标记前 3 秒回听';
   jump.onclick=()=>{if(!ready)return;tell('从标记前 3 秒回听。');loopOn=false;renderLoop();player.seekTo(Math.max(0,time-3),true);player.playVideo();setFollow(true);update(true);};
   remove.textContent='×';remove.setAttribute('aria-label','删除 '+format(time)+' 标记');
   remove.onclick=()=>{marks=marks.filter(t=>t!==time);saveMarks();renderMarks();};row.append(jump,remove);list.append(row);
  }
 }
 function parseLoopTime(value){
  const text=value.trim();if(!text)return null;
  if(!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text))return NaN;
  const parts=text.split(':').map(Number);
  if(parts.length>1&&parts.slice(1).some(n=>n>=60))return NaN;
  return parts.reduce((total,n)=>total*60+n,0);
 }
 function readLoopInputs(){
  const a=parseLoopTime(byId('loop-a-input').value),b=parseLoopTime(byId('loop-b-input').value);
  loopOn=false;
  if(Number.isNaN(a)||Number.isNaN(b)){renderLoop(false);tell('时间格式：1:11:14、27:16 或秒数。');return false;}
  if(a!==null&&b!==null&&b-a<1){renderLoop(false);tell('终点需至少比起点晚 1 秒。');return false;}
  loopA=a;loopB=b;renderLoop(false);return true;
 }
 byId('loop-a-input').onchange=readLoopInputs;
 byId('loop-b-input').onchange=readLoopInputs;
 function renderLoop(syncInputs=true){
  if(syncInputs){byId('loop-a-input').value=loopA===null?'':format(loopA);byId('loop-b-input').value=loopB===null?'':format(loopB);}

  loopLabel.textContent=(loopA===null?'未设起点':format(loopA))+' → '+(loopB===null?'未设终点':format(loopB));
  byId('toggle-loop').textContent=loopOn?'循环：开':'开启循环';byId('toggle-loop').setAttribute('aria-pressed',String(loopOn));
 }
 byId('set-loop-a').onclick=()=>{if(!ready)return;loopA=player.getCurrentTime();loopOn=false;if(loopB!==null&&loopB<=loopA)loopB=null;renderLoop();tell('已设置循环起点。');};
 byId('set-loop-b').onclick=()=>{if(!ready)return;const time=player.getCurrentTime();if(loopA===null||time-loopA<1){tell('请先设置起点，终点需至少晚 1 秒。');return;}loopB=time;loopOn=false;renderLoop();tell('已设置终点，点击开启循环。');};
 byId('toggle-loop').onclick=()=>{if(!ready)return;const wasOn=loopOn;if(!readLoopInputs())return;loopOn=wasOn;if(loopA===null||loopB===null){tell('先在播放时设置起点和终点。');return;}loopOn=!loopOn;renderLoop();if(loopOn){player.seekTo(loopA,true);player.playVideo();setFollow(true);update(true);}};
 byId('clear-loop').onclick=()=>{loopOn=false;loopA=loopB=null;renderLoop();tell('循环已清除。');};
 byId('hide-transcript').onclick=()=>{
  transcriptHidden=!transcriptHidden;pane.hidden=transcriptHidden;byId('transcript-placeholder').hidden=!transcriptHidden;
  byId('hide-transcript').textContent=transcriptHidden?'显示文稿':'隐藏文稿';byId('hide-transcript').setAttribute('aria-expanded',String(!transcriptHidden));
  if(!transcriptHidden)update(true);
 };
 byId('mark-listening').onclick=()=>{if(!ready)return;const time=Math.floor(player.getCurrentTime());if(!marks.includes(time)){marks.push(time);marks.sort((a,b)=>a-b);saveMarks();renderMarks();}else tell('这个时间点已标记。');};
 renderMarks();renderLoop();

 document.addEventListener('study-lookup-open',browse);
 const captionCacheKey='youtube-study-captions-v2-'+new URLSearchParams(location.search).get('v');
 const library=window.YT_STUDY_LIBRARY||{};
 const videoId=new URLSearchParams(location.search).get('v');
 let remoteTime=0,remoteState=2;
 offset.value=localStorage.getItem('study-offset-'+videoId)||'0';
 function command(action,value){parent.postMessage({channel:'youtube-study-command-v1',videoId,action,value},'https://www.youtube.com');}
 player={getCurrentTime:()=>remoteTime,getPlayerState:()=>remoteState,seekTo:t=>command('seek',t),playVideo:()=>command('play'),pauseVideo:()=>command('pause')};

 // A per-video correction is a display preference. Never shift the audio,
 // seek the video, or rewrite imported and edited source timestamps.
 const correction=document.createElement('button');
 correction.type='button';correction.id='reading-offset';
 const playClock=byId('play-clock');
 playClock.before(correction);
 playClock.title='按住 Option 或 Alt 点击正在听到的词，可校准本视频的文稿';
 function displayOffset(){
  const seconds=Number(offset.value)||0;
  correction.hidden=!seconds;
  const label=(seconds>0?'提前':'延后')+Math.abs(seconds).toFixed(1)+' 秒';
  correction.textContent=label+' ×';
  correction.title='恢复原时间轴';correction.setAttribute('aria-label','文稿'+label+'，点击恢复原时间轴');
 }
 displayOffset();
 correction.onclick=()=>{offset.value='0';offset.onchange();};
 pane.addEventListener('click',e=>{
  const word=e.target.closest('.spoken-word[data-word-time]');
  if(!e.altKey||!word||word.dataset.nonSpeech||untimed||!ready)return;
  e.preventDefault();e.stopImmediatePropagation();
  const now=player.getCurrentTime(),raw=Number(word.dataset.wordTime);
  if(!Number.isFinite(raw)||Math.abs(raw-now)>120)return;
  const i=afterTime(raw);
  const target=raw+(timed[i-1]?.wait||0),next=starts[i]+(timed[i]?.wait||0);
  // Round into the chosen word, including on a paused frame.
  const correction=Math.ceil((target-now)*10-1e-6)/10;
  offset.value=String(now+correction>=next?Math.round((target-now)*10)/10:correction);
  setFollow(true);offset.onchange();
 },true);
 const dialogue=window.YTStudyDialogue;
 let lastVoiceMarks='',liveReader=null;
 const voice=window.YTStudyVoice.create({
  command,render:()=>{
   if(liveReader&&voice.listening){liveReader.refresh();return;}
   if(dialogueRows.length)loadCaptions(dialogueRows,dialoguePrepared,true,false,true);
  },
  canRender:()=>follow&&!byId('caption-editor')&&!document.getSelection()?.toString()&&
    byId('eudic-selection-card')?.hidden!==false
 });
 const dialogueKey='youtube-study-dialogue-v1-'+videoId;
 let localTextEdits={};const textEditKey='youtube-study-text-edits-v1-'+videoId;try{localTextEdits=JSON.parse(localStorage.getItem(textEditKey)||'{}');}catch(e){}
 let dialogueRows=[],dialoguePrepared=null,dialogueState={edits:{},names:{host:'主持人',guest:'嘉宾',other:'其他说话人'}},dialogueHistory=[],selectedWord=null;
 function saveDialogue(){try{localStorage.setItem(dialogueKey,JSON.stringify(dialogueState));}catch(e){tell('分段已应用，但存储空间不足；请导出对话备份。');}}
 function rerenderDialogue(){loadCaptions(dialogueRows,dialoguePrepared,true);}
 function applySpeaker(speaker){
  if(!dialogueRows.length){tell('请先读取字幕。');return;}
  let w=selectedWord;if(!w||!pane.contains(w))w=words[Math.max(0,wordIndex)]||words[0];
  if(!w){tell('请先选择换人的起始词。');return;}
  if(dialogueHistory.length>=50)dialogueHistory.shift();dialogueHistory.push(JSON.stringify(dialogueState));
  dialogueState.edits[w.dataset.sourceRow+':'+w.dataset.sourceToken]={speaker,role:''};
  refreshTurns(w);tell('已从所选词切换至 '+speaker+'，可撤销。');
 }
 function refreshTurns(w){
  const row=w?.dataset.sourceRow,token=w?.dataset.sourceToken,top=w?.getBoundingClientRect().top,scroll=pane.scrollTop;
  saveDialogue();selectedWord=null;rerenderDialogue();
  if(!follow){
   const target=words.find(el=>el.dataset.sourceRow===row&&el.dataset.sourceToken===token);
   pane.scrollTop=target?pane.scrollTop+target.getBoundingClientRect().top-top:scroll;
  }
  byId('undo-turn').disabled=!dialogueHistory.length;
  byId('dialogue-selection').textContent='点选换人处的第一个词';

 }
 function makeDialogueTools(){
  if(byId('correct-caption'))return;
  const editButton=document.createElement('button');editButton.id='correct-caption';editButton.textContent='校对当前字幕';editButton.onclick=()=>{
   if(!dialogueRows.length){tell('先读取普通字幕，再点正文中的错误词进行校对。');return;}
   const w=selectedWord&&pane.contains(selectedWord)?selectedWord:words[Math.max(0,wordIndex)];if(!w){tell('先点正文中的一个词。');return;}
   const index=Number(w.dataset.sourceRow),row=dialogueRows[index];if(!row)return;
   setFollow(false);player.pauseVideo();byId('caption-editor')?.remove();
   const dialog=document.createElement('dialog');dialog.id='caption-editor';const title=document.createElement('h3');title.textContent=row.untimed?'校对文稿':'校对字幕 · '+format(row.time);
   const source=document.createElement('p');source.textContent='原字幕：'+row.text;
   const field=document.createElement('textarea');field.id='caption-edit-text';field.rows=4;field.setAttribute('aria-label','修正后的字幕');
   const key=JSON.stringify([row.time,row.text]);field.value=localTextEdits[key]?.after||window.YTStudyCaptionCorrections.apply([row],videoId).rows[0].text;
   const note=document.createElement('p');note.textContent='只修改文稿，不修改视频或字幕起始时间；改字数后句块切换时间仍为估算。';
   const save=document.createElement('button');save.textContent='保存修正';save.id='caption-edit-save';save.onclick=()=>{const after=field.value.trim();if(!after){field.setCustomValidity('请保留字幕正文');field.reportValidity();return;}const next={...localTextEdits,[key]:{after,time:row.time,before:row.text}};try{localStorage.setItem(textEditKey,JSON.stringify(next));localTextEdits=next;}catch(e){tell('保存失败：浏览器存储空间不足。');return;}dialog.close();dialog.remove();selectedWord=null;rerenderDialogue();tell('修正已保存到本视频，原字幕保留。');};
   const restore=document.createElement('button');restore.textContent='恢复原字幕';restore.id='caption-edit-restore';restore.onclick=()=>{const next={...localTextEdits};delete next[key];try{localStorage.setItem(textEditKey,JSON.stringify(next));localTextEdits=next;}catch(e){tell('恢复失败：无法写入浏览器存储。');return;}dialog.close();dialog.remove();selectedWord=null;rerenderDialogue();tell('已撤销个人修正；经确认的内置勘误仍保留。');};
   const cancel=document.createElement('button');cancel.textContent='取消';cancel.onclick=()=>{dialog.close();dialog.remove();};dialog.append(title,source,field,note,save,restore,cancel);document.body.append(dialog);dialog.showModal();field.focus();
  };byId('toggle-play').parentElement.append(editButton);

  const tools=document.createElement('div');tools.id='speaker-tools';tools.hidden=true;
  const hint=document.createElement('span');hint.id='dialogue-selection';hint.textContent='点选换人处的第一个词';
  const who=document.createElement('select');who.setAttribute('aria-label','说话人');
  for(const name of 'ABCDEFGHI')who.add(new Option(name,name));
  const split=document.createElement('button');split.textContent='从此词换人';split.onclick=()=>{
   if(!selectedWord||!pane.contains(selectedWord)){hint.textContent='请先点选换人处的第一个词';return;}
   applySpeaker(who.value);
  };
  const undo=document.createElement('button');undo.id='undo-turn';undo.textContent='撤销换人';undo.disabled=true;
  undo.onclick=()=>{if(dialogueHistory.length){dialogueState=JSON.parse(dialogueHistory.pop());refreshTurns(selectedWord);}};
  tools.append(hint,who,split,undo);editButton.parentElement.append(tools);
  pane.addEventListener('click',event=>{const w=event.target.closest('.spoken-word');if(!w||w.dataset.sourceRow===undefined)return;selectedWord?.classList.remove('dialogue-selected');selectedWord=w;w.classList.add('dialogue-selected');browse();if(byId('dialogue-selection'))byId('dialogue-selection').textContent=(untimed?'已选择':'起点 '+format(Number(w.dataset.wordTime)))+' · '+w.textContent.trim();});
 }
 function loadCaptionText(text){return dialogue.parse(text);}
 let languageControl,speech;
 function renderSpeech(rows,language){
  const title=new URLSearchParams(location.search).get('title')||'原声文稿';
  const scroll=pane.scrollTop;
  loadCaptions(rows,{speech:true,title,language,source:'本机自动转写',speaker_basis:'按原声分段 · 句块切换时间为估算，识别可能有误。'});
  if(!follow)pane.scrollTop=scroll;
 }
 
 // The transcript panel displays whole seconds. Keep the original rows for
 // editing and exports. Only apply timing estimates to the playback copy.
 function playbackRows(rows){
  if(!nativeTranscript)return rows;
  const playback=rows.map(row=>{
   if(row._ms||row.endMs!=null||row.untimed||!Number.isInteger(row.time))return row;
   // Local listening check, tied to the exact two auto-caption rows. A new
   // transcript or a personal correction must never inherit stale word indices.
   if(videoId==='ACucrVBq8Yg'){
    const text=row.text.trim().toLowerCase().replace(/\s+/g,' ');
    if(row.time===44&&text==='but the biggest thing was bill was really focused on software before almost anybody else had a clue that it was')
     return {...row,_ms:[44080,44230,44350,44690,44910,45150,45400,45560,45900,46300,46480,47450,47900,48200,48600,49850,50000,50130,50650,51030,51150],endMs:51300};
    if(row.time===51&&text==="really the software bill how about the contribution of steven apple well first i want to clarify i'm not fake steve")
     return {...row,_ms:[51300,51500,51650,52850,53110,53240,53850,53970,54500,54630,55020,56080,56280,56440,56520,56640,56740,57070,57260,57500,57790],endMs:58100};
   }
   // Listened to the opening narration. The pauses around the splash and
   // resurfacing are inside transcript rows. Reject edited/resplit cues.
   if(videoId==='tjlKG-5Ng78'){
    const text=row.text.trim().toLowerCase().replace(/\s+/g,' ');
    if(row.time===0&&text==="this little baby right here is my underwater bow and arrow and i personally think it's the hardest way to catch food around here i have no idea")
     return {...row,_ms:[80,250,520,830,1020,1290,1450,1610,2130,2310,2420,2630,2740,2860,3340,3470,3600,3690,4180,4390,4520,4830,5100,5480,5790,5930,6160,6500],endMs:7300};
    if(row.time===7&&text==='how i landed this fish my other main goal is i really really need some fish for')
     return {...row,_ms:[7410,7670,7800,8240,8470,10280,10400,10610,10880,11720,11910,12030,12480,12750,12920,13080,13320],endMs:13450};
    if(row.time===14&&text==="home honestly man i never thought that that would happen i've spent my whole life out here and i never in my wildest")
     return {...row,_ms:[13450,15790,16350,16720,16860,17100,17340,17460,17630,17790,18100,18320,18560,18680,19000,19240,19370,19600,19940,20260,20700,21000,21300],endMs:22400};
   }
   // The visible native timestamp already marks a cue start. A second
   // artificial delay here would postpone every line and every word.
   return {...row,_estimated:true};
  });
  if(videoId==='fy1DRAiM21Q')return cabinetCues(cabinetTiming(playback));
  return videoId==='7Hgzzrsg0lE'?reviewedPause(playback):playback;
 }
 // Listening pass on the native English track, 09:06–09:39. The quick
 // interview and the walk to the building have different pacing. Keep the
 // observed starts on the playback copy only, never on imported captions.
 function cabinetTiming(rows){
  const first=rows.findIndex(r=>r.time===546);
  if(first<0)return rows;
  const sample=rows.slice(first,first+5);
  // Check time, text and speaker before applying any index-based corrections.
  if(sample.some(r=>!r._estimated||r._ms||r.endMs!=null||r.nonSpeech||r.lesson)||
     dialogue.fingerprint(sample.map(r=>({...r,text:dialogue.tokens(r.text).map(cleanToken).join(' ')})))!=='58e9a7d8'||
     rows[first-1]?.time===546||!(rows[first+5]?.time>=582))return rows;
  // Median lead at 25 phrase boundaries was about half a second. Compensate
  // only whole-second estimates on this track. Preserve exact clocks, the
  // first frame, and simultaneous timestamps.
  const copy=rows.map((r,i)=>{
   if(!r._estimated||!r.time||r._ms||r.endMs!=null||r.nonSpeech||r.speaker||r.lesson||
      rows[i-1]?.time===r.time||rows[i+1]?.time===r.time||
      (rows[i+1]&&rows[i+1].time>r.time&&rows[i+1].time<=r.time+.5))return r;
   return {...r,time:r.time+.5};
  });
  // Centiseconds from 09:00. The first word of each sense group was checked
  // against the audio. Interior positions support lookup and speaker labels.
  const clocks=[
   [661,679,695,708,729,737,748,763,772,801,812,825,837,863,872,887,910,965,1004,1025,1032,1045,1084,1105,1169,1229,1246,1261,1343,1366,1388],
   [1400,1445,1495,1502,1512,1541,1577,1608,1618,1661,1713,1725,1769,1781,1835,1853,1904,1913,1923,1997,2040,2084,2110,2136],
   [2195,2227,2287,2302,2315,2326,2333,2341,2394,2440,2474,2482,2492,2530,2576,2583,2590,2600,2618,2629,2638,2691,2700,2712,2722,2747,2756,2774,2782,2834,2845,2863,2876,2885,2912,2923,2932,2967,2980,2997,3006,3038],
   [3066,3079,3088,3108,3115,3121,3129,3137,3191,3200,3213,3220,3237,3245,3254,3265,3274,3295,3352,3365,3398,3444,3454,3461,3468,3476,3488,3509,3525],
   [3573,3584,3598,3607,3643,3669,3685,3702,3709,3729,3740,3747,3752,3810,3821,3830,3857,3867,3926]
  ];
  // Interpolate the unheard end of the last caption only, meeting the next
  // cue without a jump in time. Keep source row and token indices stable.
  const tail=clocks.at(-1),n=dialogue.tokens(sample.at(-1).text).length-tail.length;
  const end=(copy[first+5].time-540)*100;
  for(let j=0;j<n;j++)tail.push(Math.round(3946+(end-3946)*j/n));
  clocks.forEach((times,k)=>{
   const ms=times.map(t=>540000+t*10);
   copy[first+k]={...sample[k],time:ms[0]/1000,_ms:ms,_estimated:false,_cabinetTiming:true};
  });
  return copy;
 }
 // Short YouTube cues use whole seconds. Match a unique five-word window
 // near the expected position, independently of the long panel's line breaks.
 // Store only checksums and times. The second table uses milliseconds from
 // the on-screen captions around 11:52–12:36.
 function cabinetCues(rows){
  const cues=new Map();
  function read(table,screen){
   for(const pair of table.trim().split(/\s+/)){
    const [key,t]=pair.split(':');
    cues.set(key,{time:screen?Number(t):Number(t)*1000+500,screen});
   }
  }
  read(`
   8b1ba549:1 6ba155d6:2 61d7a161:4 f7df7884:6 b34c72c8:7 aab2312b:9 23f5889e:11 126f9ae:13
   ea146333:14 2f09dbc0:15 caba06de:16 1547fa27:18 4dd437e5:20 9c533248:33 c57d7010:35 cff7563b:37
   8926c232:38 aafa6e3b:40 fd564ada:41 63ebcccf:42 a47129e7:44 c86dd988:46 59a65740:48 bb51a14b:50
   d5a3e8c8:52 dccd7876:54 8a7975bc:55 557238bc:57 3949a1b4:58 14b6fc40:62 85dc27e8:63 7ba58eee:65
   2bb77ea7:67 93858030:68 ef9d47d8:70 e006773d:72 7dd1daa:73 1f76b56d:74 bdb100d3:76 44c16513:77
   db173815:78 87188902:81 97a10629:83 6445b1f5:84 f8acfc79:86 8e5ace0a:97 afc232f4:103 37f56808:106
   eb38974b:109 d810e433:110 f6f15231:113 21dafb5d:115 1de3b25:116 349cdaf2:117 565ebc9c:118 bbbd89bc:121
   569cf7a0:122 67f3f55d:123 a9344d9c:124 650085fc:125 802f6564:126 1b582631:130 1240af42:132 2a434f5f:133
   829cea36:136 2f672db6:137 b21a8f83:140 a02a2ce6:143 d1bcdb61:144 c854abc3:146 a588e51e:147 25bbfe8c:152
   746daa61:153 317e547c:154 2077fccc:155 df308e37:156 82e5e600:158 4c752e3f:159 e1b257ed:160 fbd759df:165
   b4b87ba3:166 1b1597b6:168 40f0f10a:169 a69a04db:171 529badfb:173 dde9d81e:177 7e70ec55:178 6d80c854:180
   bdfefd7a:181 548557de:182 beac3625:185 c3865546:186 cb7d5e28:188 e0fe4e1:189 9a08b7bf:191 1f91724a:192
   2612e8d7:194 edd9a3e7:195 e53c75ce:197 1f422b3:198 56397b9:200 e388bc4b:201 616aa063:203 950f76b1:205
   2f2d5baa:206 28c04eb1:208 9f5092a6:209 eeb4969f:210 7c3311b6:211 2ec49d80:212 725ef221:213 ef88a6ba:215
   78ee5c08:216 8f34326e:217 79e8678e:219 ae76efd5:220 eba1db0e:221 abd3ef84:222 c41ffad3:226 5b7ac4c3:228
   52e8851b:229 3585136b:231 2c1bb0fc:232 ee28f1ae:233 13413eaa:234 a20c570c:235 4c99cb02:236 3548c33b:237
   31e670a8:238 2f1402e4:240 720c99eb:242 a6c1f19b:243 851b4e7b:247 55c27fe7:248 5f284b18:249 d3ac1d09:251
   feb0b77a:253 18d07e06:255 8adc0cc5:256 951618c:259 ff30cd82:261 4230a869:262 71874243:264 21c8cb95:265
   a11c4ba7:267 9b808ee7:269 5912cf48:270 eaf1343f:273 f81f6063:274 e7469ab4:277 46ca74be:279 14a2a700:280
   d9e2ec9e:283 1b13d9b:284 55ae999e:287 b7b7678f:289 f9980d5a:291 37317845:292 168f4470:295 cf6be855:296
   604e1736:297 f6c769fd:298 105acc33:299 638b1067:301 f15a4a7e:303 cc242921:304 f157a2f8:305 459e07b:307
   3872db66:309 3cddf742:311 5a81f420:312 ca00263a:314 5770ca54:316 99d512ce:318 e8f32576:320 c5524074:321
   eaf7f33c:323 87450f79:326 d39a7bec:327 80fb2c21:330 c5ef7a59:331 9d67e12a:335 b1d03326:336 5c79ab19:337
   ab31d316:339 1dd875e5:340 e121ba7e:342 ba9b0c2d:343 a9f4dd5:345 2b90b685:346 49c23bdb:347 29ff7d66:354
   2cd52081:355 2de913d3:356 cb55fb8:358 e8cdfc62:360 1d811311:361 ee314491:363 14ae191e:365 c95af14f:366
   5c29a5e4:367 9fa5eba5:369 fa061c25:370 5b03e378:372 4a653964:374 db5cdd88:375 1e7aa3fa:377 b920bcac:378
   c54ed251:379 24745772:381 df706162:383 d7ab5212:385 455ac7c4:386 8a912e6f:388 32c54d3d:389 54e7721d:391
   77a6c872:393 4cdc9efe:394 1f0afb2:395 56a0c0c4:397 b29a0b44:398 b0cbd672:400 f879e3a8:402 45fdee00:404
   9f47caa9:405 1c4b2b0a:407 244f203f:408 d9a781ff:409 9c1acb61:410 bc99c8e9:412 ba69fa89:413 d217218b:415
   d3cbeadd:416 b9e74ef7:418 c8747a2f:420 89b66fdb:422 ccad09f3:423 289f56a0:424 772a82a1:425 e8bcf476:426
   637bfffb:428 70d27d4f:430 e1ed361a:431 c11c1664:432 89785739:434 93e96649:436 facbefe9:438 82833a33:439
   34b8043f:442 b7e232c3:444 73892b0a:446 fc4589c7:447 41f5dcb3:448 b9a19615:449 9c598a92:451 aec3283a:455
   3d26a75:456 c1ba19c8:457 8987fa1a:459 8acede9:460 9b9313f5:463 2aeb2c5f:464 55080a7a:466 3fb461e:467
   1cf5c695:469 edbe31e8:471 ad186238:475 9978e18d:476 bc828ee7:477 b421c853:478 c0b1523:479 eb42f8fb:480
   67d4bee7:482 87560d4a:483 1c74faaa:485 1cb046e8:486 f980876e:488 82979963:490 823650:492 fc3c3843:495
   6e1186d9:497 22f876f5:503 f3d80efd:504 c9d63976:505 8c1af884:506 3b3832b8:508 4e0e95f2:509 49a9f6a4:511
   7be632ba:512 57f8716e:514 b9a9453e:515 4d63fd77:517 b474163c:519 50ce627d:521 6bb07242:524 4c6ea0ae:525
   f2ed75f4:528 5c7bc221:530 f6de5d10:531 4c1e139:534 e9fc3b16:536 2383434b:537 c5df2ed0:539 e0f7d374:540
   48486091:543 1f2afe52:544 8ee08c28:585 4ccaaad8:587 474b3584:589 7f09d569:591 7bee99b7:594 16404566:597
   9854baac:598 2a07efa9:599 d2da94cc:601 eaede25a:602 191584a7:605 90491342:607 e773cc8c:611 fd52a708:613
   7085c522:615 f54d5d53:616 8d2634b8:618 35f1e0c9:619 9f827c4b:621 4d7f6887:622 e40749cd:624 5a42c583:626
   e6a131cc:627 ea6dd1de:628 f76f28ec:629 e79cb5e6:631 70f5a8f5:635 e09e09e3:638 a04ee2fd:639 88c08205:640
   8a4b5462:641 cea199de:646 4c28a433:647 e4d4b411:649 1b2a4623:650 b84ba875:652 7aeba947:654 e0cb1697:656
   90944faf:658 f22b95da:661 bca0551e:662 56242c01:664 70973dbc:669 41dde13f:671 7cf34dd0:674 d4cf6dc1:675
   f94cbe9d:676 ca6f934c:677 297156f6:679 57b31a29:680 bef4b261:682 e1051fd6:684 d66261f3:685 d67a2a25:687
   413dec42:689 f276a0bf:690 ee5d963e:692 58ebe8b9:693 159223cc:694 9ec82443:696 ed4720c6:698 2fd070a7:700
   3079eeb7:702 b22118c0:704 2822a61:705 722f2b6b:707 c5ea1cd1:709 d0514d8e:757 8f4a5560:759 990e893f:761
   5acd23c1:762 b0764593:764 9db8dea1:766 faf9f24f:768 1a8fbf59:769 579a2461:771 b32e8bd3:773 2cc4aa01:775
   43b27926:776 e4c86fce:778 fabff0e3:780 2b2635ae:781 31e20a3f:783 ba898def:785 d9de049b:787 6cd5a148:788
   a0e345fd:790 c936fe09:792 f012ba6e:793 99ec7f72:794 de92b263:796 32248dea:798 9aa135aa:800 28d650c9:801
   6b00822b:803 4d015c62:805 24ceab30:807 b729360:808 4ea16cac:810 b0d22d5a:811 cc709a2b:813 87de0b0f:815
   9d5625fc:816 9a9c6c83:817 729f0429:819 cd4c15f4:823 aa350e5f:826 a4431de4:827 38183544:828 12c5e60:830
   c657a10:832 68f36de0:833 4369a32:835 ed58e1f2:836 321a746:838 840e29b0:839 32a7ada3:843 cf412c8:845
   9bbab3ce:846 e66e8110:847 50548162:849 21ab70c:852 9125cd88:854 feccd1b8:858 8e74f4ac:860 e1f6e7da:861
   f581e3ce:864 22805ac6:865 398d608a:867 c3b1c890:868 d70b7b83:869 df987c9d:871 424e2f9c:875 7f9bbc2b:877
   9e009b0a:879 c417a38d:880 235aadfe:882 dd3f3d2d:883 f51b7680:886 3e7b1c49:889 a53d448f:891 f658dc63:893
   da337d5d:895 e8ba8fc2:896 ee6715d4:900 6752a7ac:902 5948492e:904 fd477e9e:906 253cdd0e:910 c52ded01:911
   73cf3095:912 f224cbc2:920 918d2089:922 1efe9d3c:924 b5a4add6:925 5b045401:926 7a537075:927 e9e35ad7:929
   b91efc5a:931 cb1c6dd1:932 f627b3e1:934 79de1488:935 3f6f50f2:937 a8ed3582:939 19ee2e4d:941 5b964009:945
   9c43df5d:946 6285f7d0:949 2e273474:951 da76213f:953 2ff81e08:954 d7ff3267:956 73945f4d:958 b6d9a3f2:959
   b8e1898e:961 3bd5c373:963 7ac5ba22:964 abce81e3:966 e818ddfd:967 9231a8f7:970 ce3128e5:972 82a4e4d7:973
   bd2afd37:975 92b2bdb0:978 74a80cd5:981 24609e2a:982 18c08cbe:988 5a5ca711:990 9b99d05e:992 5227785f:994
   ad82daf3:996 6043eeda:997 b3af6df1:999 4081c63b:1001 a2bb0b32:1002 7cbe7eca:1004 fee478bc:1005 a90590c1:1007
   d7d20748:1008 14632716:1010 9b0d6e2e:1013 6d361bc1:1015 da5babda:1017 5bf01fb8:1019 3b66f5cd:1020 d25ba238:1024
   d06b58bc:1026 f25c4fcf:1028 a1e4590a:1030 33042439:1033 7d5f6632:1035 fbfc33d0:1037 d9ba0c79:1039 63de51f8:1040
   16ecf046:1042 15747784:1043 6b9aa1b:1045 228663c8:1046 16ebbbea:1048 9f2f90f8:1049 c4814cf6:1050 214bbd6:1052
   b46417b7:1054 d238ea03:1056 7811c21c:1058 6a954d88:1059 e54a42c2:1061 95e060fa:1062 fbcaef2d:1064 540c9e1c:1065
   45d82407:1067 68616da0:1068 e74d29d:1070 b314e310:1071 482167e:1073 475de492:1076 9cffffbe:1077 bb4c22f3:1079
   1b731a35:1081 4381b84b:1082 dd9df3ec:1084 40554cca:1085 ce8fea41:1088 e67801a0:1089 9d6e7c21:1090 14ca3b7:1092
   d6d36991:1093`,false);
  read(`
   9dc312ef:711150 11dc289c:712060 a1b40ba9:713120 ef422d30:713790 c79fa4b9:714820 6fcc407f:715460 9a2f0f2e:715990 94db866:716950
   e8f69cd0:717590 9d1bdafd:718410 5eb5cf25:718940 6a7710c6:719650 dc097c9a:719930 cb35d96:722570 57041429:723270 da05cfce:723880
   dfbd98c2:724430 de6b4f3e:725020 ddeced4c:726020 b1661c4d:727050 75f400d6:727830 4853a281:728660 234b3c4a:729710 18fd691e:730990
   4c604225:731960 cf479802:732260 4bd71ede:733130 c469384:734470 55453418:735210 2ed1f320:736100 2636c97:737140 c1895063:738060
   95f5cafb:738760 b0a839ef:739890 b698276e:740570 51b65fd:741420 61860eee:742080 b3a78dc3:743050 b76c18ef:743830 a5d6f16d:744740
   81d9e587:745450 af557d73:746160 e955caf9:747130 4d480e7e:747790 a6079b58:748850 1b0e61e4:749800 8fe628e8:750510 dabf5630:751210
   8574dd9c:752400 dda1c7c5:752990 b72135a7:754370 b5a36504:755170 f50a57ee:756290`,true);
  const base=estimateRhythm(rows),out=rows.slice();
  let line=[],words=[];
  function align(stop){
   if(!words.length)return;
   const matches=new Map(),tokens=words.map(w=>w.token);
   for(let i=0;i+5<=words.length;i++){
    const key=dialogue.fingerprint([{time:0,text:tokens.slice(i,i+5).join(' ')}]);
    const cue=cues.get(key);
    if(!cue||Math.abs(cue.time-words[i].base)>2200)continue;
    // Ignore a repeated or edited context if it could refer to either cue.
    matches.set(key,matches.has(key)?null:{i,...cue});
   }
   const anchors=[...matches.values()].filter(Boolean);
   // The second "what you know" is already on screen at 12:01.559.
   // Require both repetitions, even when YouTube splits them between rows.
   const repeat=tokens.findIndex((s,i)=>s==='focus'&&Math.abs(words[i].base-720160)<2200&&
    tokens.slice(i,i+8).join(' ')==='focus on what you know what you know');
   if(repeat>=0)anchors.push({i:repeat,time:720160,screen:true},{i:repeat+5,time:721540,screen:true});
   const enough=anchors.filter(a=>!a.screen).length>=8;
   // Pin the edges shared with a precise or otherwise ineligible row.
   const first=line[0].k,before=rows[first-1];
   const points=[];
   if(!words[0].base||before?._ms||before?.endMs!=null)points.push({i:0,time:words[0].base,edge:true});
   for(const a of anchors.sort((a,b)=>a.i-b.i)){
    if(!a.screen&&!enough)continue;
    if(stop-a.time<45*(words.length-a.i))continue;
    const prev=points.at(-1);
    if(prev&&(a.i<=prev.i||a.time-prev.time<50*(a.i-prev.i)))continue;
    points.push(a);
   }
   if(points.filter(a=>!a.edge).length<2)return;
   points.push({i:words.length,time:stop,edge:true});
   // Warp the estimated rhythm only between nearby matches. Taper back to
   // the source over three seconds across edits, gaps and unmatched ends.
   let pos=0;
   for(let i=0;i<words.length;i++){
    while(pos<points.length&&points[pos].i<i)pos++;
    const a=points[pos-1],b=points[pos],w=words[i];
    const left=a&&words[a.i].base,right=b.edge?b.time:words[b.i].base;
    let delta=0;
    if(a&&right-left<=6000){
     const f=(w.base-left)/(right-left);
     delta=a.time+f*(b.time-a.time)-w.base;
    }else if(a&&w.base-left<3000)delta=(a.time-left)*(1-(w.base-left)/3000);
    else if(right-w.base<3000)delta=(b.time-right)*(1-(right-w.base)/3000);
    w.time=Math.round(w.base+delta);
    w.screen=(a?.screen&&w.base-left<3000)||(b?.screen&&right-w.base<3000);
    w.used=w.time!==w.base||(!b.edge&&b.i===i);
    if(!Number.isSafeInteger(w.time)||(i&&w.time<=words[i-1].time))return;
   }
   if(words[0].time<0||words[0].time<=(before?._ms?.at(-1)??before?.time*1000)||
      words.at(-1).time>=stop)return;
   for(const {k,start,end} of line){
    const group=words.slice(start,end);
    if(!group.some(w=>w.used))continue;
    const ms=group.map(w=>w.time),screen=group.some(w=>w.screen);
    out[k]={...rows[k],time:ms[0]/1000,_ms:ms,_estimated:!screen,_shortCue:!screen,_screenCue:screen};
   }
  }
  for(let k=0;k<rows.length;k++){
   const r=rows[k],next=rows[k+1],parts=dialogue.tokens(r.text).map(cleanToken);
   const until=next?.time??r.time+5;
   if(!r._estimated||r._ms||r.endMs!=null||r.speaker||r.nonSpeech||r.untimed||r.lesson||
      rows[k-1]?.time===r.time||until<=r.time||until-r.time>20||!parts.length){
    align(r._ms?.[0]??Math.round(r.time*1000));line=[];words=[];continue;
   }
   const start=words.length;
   parts.forEach((token,i)=>words.push({token,base:base[k]._ms?.[i]??
    Math.round(1000*(r.time+(until-r.time)*i/parts.length))}));
   line.push({k,start,end:words.length});
   if(!next)align(Math.round(until*1000));
  }
  return out;
 }
 // Listening check around 20:42. Speech slows markedly mid-sentence, then
 // speeds up. Match the entire passage across YouTube's changing row breaks.
 // Source captions, imported clocks and other occurrences remain untouched.
 function reviewedPause(rows){
  const check=('seth is the bestselling author of more than 20 new york times bestsellers '+
   'he is also an expert on pushing through resistance and procrastination '+
   'this was one of our most watched episodes on youtube of the mel robbins podcast in 2026 '+
   'but whats so cool about this episode is that it had more').split(' ');
  // Approximate onsets, milliseconds relative to 20:00.
  const heard=[
   26640,26830,26960,27200,27900,28440,28590,28920,29640,30220,30390,30550,30810,
   31530,31680,31810,32200,32320,32930,33120,34230,35110,37020,37240,
   38470,38620,38780,38950,39060,39420,40200,40730,41480,41650,42040,42150,42340,42610,43010,43980,44240,
   45360,45490,45690,46140,46540,46790,46980,47710,47850,47980,48100,48630
  ];
  const tokens=[],lines=[];
  rows.forEach((r,i)=>{
   if(r.time<1200||r.time>1265)return;
   const terms=dialogue.tokens(r.text).map(cleanToken);
   lines.push({i,begin:tokens.length,end:tokens.length+terms.length});
   tokens.push(...terms);
  });
  const at=tokens.findIndex((t,i)=>t===check[0]&&check.every((s,k)=>tokens[i+k]===s));
  if(at<0||check.length!==heard.length)return rows;
  const stop=at+heard.length,left=lines.find(l=>l.end>at);
  // Ease back into the next untouched source timestamp. Never compress the
  // remaining words to make up for the pause in one or two frames.
  const right=lines.find(l=>l.end>=stop&&rows[l.i+1]?.time>=1249.55+(l.end-stop)*.22);
  if(!right||rows[left.i].time>1227||rows[right.i+1].time>1268)return rows;
  const from=left.i,to=right.i,begin=rows[from].time*1000,end=rows[to+1].time*1000;
  if(rows.slice(from,to+1).some(r=>!r._estimated||r._ms||r.endMs!=null||r.nonSpeech||r.speaker)||
     rows[from-1]?.time===rows[from].time||rows[to].time===rows[to+1].time)return rows;
  const lead=at-left.begin,tail=right.end-stop;
  if(lead&&(1226640-begin)/lead<100)return rows;
  const times=heard.map(ms=>1200000+ms);
  const intro=Array.from({length:lead},(_,n)=>Math.round(begin+(1226640-begin)*n/lead));
  times.unshift(...intro);
  for(let n=0;n<tail;n++)times.push(Math.round(1249550+(end-1249550)*n/tail));
  times.push(end);
  const aligned=rows.slice();
  for(const l of lines){
   if(l.i<from||l.i>to)continue;
   const ms=times.slice(l.begin-left.begin,l.end-left.begin);
   aligned[l.i]={...rows[l.i],time:ms[0]/1000,_ms:ms,_estimated:false,endMs:times[l.end-left.begin]};
  }
  return aligned;
 }
 // Distribute only coarse English cues, keeping both source boundaries fixed.
 // Duration weights are deliberately bounded. They are a reading estimate,
 // not an acoustic alignment. Exact, repeated and corrected clocks win.
 function estimateRhythm(rows){
  return rows.map((r,k)=>{
   const next=rows[k+1];
   if(!r._estimated||r._ms||!next||r.endMs!=null||rows[k-1]?.time===r.time||
      next.time<=r.time||next.time-r.time>20)return r;
   const terms=dialogue.tokens(r.text);
   if(terms.length<5||!terms.every(t=>/^[\x00-\x7f’“”–…—]*$/.test(t)))return r;
   const weights=terms.map(token=>{
    const t=cleanToken(token);
    const sounds=(t.replace(/e$/,'').match(/[aeiouy]+/g)||[]).length;
    return (/^(?:a|an|and|at|as|of|on|in|it|to|the|i|for|or|is|was|do|you|my|he|we|so)$/.test(t)?.79:1)+
      Math.min(.64,Math.max(0,sounds-1)*.21)+(/[.!?,;:]["”’']?$/.test(token)?.29:0);
   });
   const start=Math.round(r.time*1000),duration=Math.round(1000*(next.time-r.time));
   const sum=weights.reduce((x,y)=>x+y,0);
   let used=0;
   const ms=weights.map((v,i)=>{
    const uniform=duration*i/weights.length;
    const delta=Math.max(-450,Math.min(450,duration*used/sum-uniform));
    used+=v;return start+Math.round(uniform+delta);
   });
   return {...r,_ms:ms};
  });
 }
 // Plan reading paragraphs once, independently of the rolling microphone-free
 // audio analysis. Only unlabelled native English captions use this path.
 function naturalBreaks(list){
  const n=list.length,raw=list.map(w=>w.text),norm=raw.map(cleanToken);
  const phrase=new Set(YTStudyChunks.split(raw).map(r=>r[0]));
  const cost=new Float64Array(n+1),back=new Uint32Array(n+1);
  const avoid=/^(?:the|an?|of|for|in|at|on|to|from|with|your|our|his|her|my|its|their|this|that|very|instead|really|because|by|and|or|but|if|do|did|does|will|would|should|could|can|you|we|i|he|she|they|it)$/;
  const transition=/^(?:(?:and |so )?now (?:do|did|you|let|what|when|if|the|here|we|i)|(?:or |but )?instead of|for (?:example|instance)|(?:first|second|third|next|last|another) (?:of|thing|step|example|technique|point)|(?:the |and the )?(?:next|first|second|third|last) (?:thing|step|example|technique|point)|on the other hand|(?:lets|let me) (?:look|say|take|go|watch|show|give)|so (?:what|why|how|heres|if)|but (?:the|heres|what|when|how|if)|in other words|that (?:means|brings)|as a result|do you (?:see|think|know|remember))\b/;
  const hard=[0];
  for(let i=1;i<n;i++)if(list[i].start-list[i-1].stop>1.5||list[i].boundary)hard.push(i);
  hard.push(n);
  for(let h=1;h<hard.length;h++){
   const begin=hard[h-1],end=hard[h];cost[begin]=0;
   for(let i=begin+1;i<=end;i++){
    const a=norm[i-1],b=norm[i],lead=norm.slice(i,i+6).join(' ');
    let penalty=7;
    if(i===end||/[.?!。？！]["'”’)]?$/.test(raw[i-1]))penalty=0;
    else if(/^(?:now|then|so|or|instead|and|but|let|do|did|does)$/.test(a)&&
      /^(?:do|does|would|did|let|me|you|instead|of|now|we|then)$/.test(b))penalty=24;
    else if(transition.test(lead))penalty=.5;
    else if(avoid.test(a)||/^(?:of|to|than|as|is|are|was|were|will|would|has|have|that|because|which)$/.test(b))penalty=18;
    else if(/[;:,]["'”’)]?$/.test(raw[i-1]))penalty=2;
    else if(phrase.has(i))penalty=/^(?:and|or|but|so|if|when|how|why|we|i|you|they|it|now|then)$/.test(b)?3:5;
    else penalty=12;
    cost[i]=Infinity;
    for(let k=i-1;k>=Math.max(begin,i-64);k--){
     const count=i-k;
     if(count<15&&k>begin)continue;
     const score=cost[k]+2.0+((count-37)/13)**2+penalty+(count<15?9:0);
     if(score<cost[i]){cost[i]=score;back[i]=k;}
    }
   }
  }
  const cuts=[n];
  for(let k=n;k>0;)cuts.push(k=back[k]);
  return cuts.reverse();
 }

 function mountReader(rows){
  const list=[];
  for(let k=0;k<rows.length;k++){
   const r=rows[k],pieces=dialogue.displayWords(r);
   const limit=r.time+r._duration;
   pieces.forEach((piece,j)=>{
    const node=document.createElement('span'),start=piece.ms/1000;
    node.className='spoken-word';node.textContent=piece.text;
    node.dataset.sourceRow=String(r._row);node.dataset.sourceToken=String(piece.index);
    node.dataset.wordTime=String(start);
    if(r._estimated)node.dataset.estimated=r._shortCue?'cue':'true';
    if(/[a-z]-[a-z]/i.test(piece.text))node.classList.add('hyphenated');
    const blocked=!!r.nonSpeech||/^\[(?:music|applause|laughter)\]$/i.test(piece.text);
    if(blocked)node.dataset.nonSpeech='true';
    const stop=j+1<pieces.length?pieces[j+1].ms/1000:limit;
    if(j===pieces.length-1&&(rows[k+1]?.time>limit+.2||r.endMs!=null))node.dataset.speechEnd=String(stop);
    list.push({node,start,stop,end:Math.min(start+.7,stop),text:piece.text,space:piece.space,
     estimated:r._estimated,coarse:!!r._estimated||!r._ms,blocked,boundary:!j&&r._boundary});
    words.push(node);
   });
  }
  const cuts=naturalBreaks(list);
  let blocks=new Map();
  function build(start,end){
   const box=document.createElement('section'),head=document.createElement('h3'),p=document.createElement('p');
   const stamp=document.createElement('a'),badge=document.createElement('span'),t=list[start].start;
   box.className='follow-cue dialogue-turn reading-block';
   box.dataset.flow='en';box.dataset.role='unknown';box.dataset.time=String(t);
   stamp.href='#';stamp.textContent=format(t);stamp.title='从 '+format(t)+' 回听';
   stamp.onclick=e=>{e.preventDefault();player.seekTo(t);setFollow(true);};
   badge.className='speaker-badge';
   head.id='t-read-'+start;head.append(stamp,badge);p.dir='auto';
   box.append(head,p);
   const groups=YTStudyChunks.split(list.slice(start,end).map(v=>v.text));
   // Only style the displayed first letter. Word text, lookup and edits
   // always operate on the unmodified original.
   if(/^[a-z]+(?:['’][a-z]+)?[.,?!]?$/.test(list[start].text))p.className='sentence-case';
   for(const [left,right] of groups){
    const chunk=document.createElement('span');
    chunk.className='sense-chunk';
    for(let i=start+left;i<start+right;i++){
     const w=list[i];chunk.append(w.node);
     if(w.space&&i+1<start+right)chunk.append(' ');
    }
    p.append(chunk);
    if(start+right<end&&list[start+right-1].space)p.append(' ');
   }
   return {box,badge};
  }

  function refresh(){
   window.YTStudyVoice.labelReading(list,voice.turns);
   const turns=[0],bases=new Set(cuts);
   let prev='',last=-1;
   for(let i=0;i<list.length;i++){
    const w=list[i],speaker=w.voice;
    const uncertain=!!speaker&&speaker!=='A'&&speaker!=='B';
    if(uncertain!==!!w.uncertain){
     w.uncertain=uncertain;
     w.node.classList.toggle('unclear-word',uncertain);
     if(uncertain)w.node.title='此处说话人待确认';else w.node.removeAttribute('title');
    }
    if(speaker!=='A'&&speaker!=='B')continue;
    if(last>=0&&speaker!==prev){
     // A short weak gap stays inline. A confirmed reply always has a turn.
     turns.push(i);
     for(let j=Math.max(1,i-8);j<=i+8;j++)if(!list[j]?.boundary&&j<list.length)bases.delete(j);
    }
    prev=speaker;last=i;
   }
   const bounds=[...new Set([...turns,...bases])].sort((a,b)=>a-b);
   const next=new Map();
   let structural=false,after=null;
   for(let k=1;k<bounds.length;k++){
    const start=bounds[k-1],end=bounds[k],key=start+'-'+end;
    let block=blocks.get(key);
    if(!block){
     structural=true;block=build(start,end);
     if(after)after.after(block.box);else pane.insertBefore(block.box,blocks.values().next().value?.box||null);
    }
    const {box,badge}=block;
    next.set(key,block);after=box;
    let name='',from=-1,to=-1;
    for(let i=start;i<end;i++){
     const speaker=list[i].voice;
     if(speaker!=='A'&&speaker!=='B')continue;
     if(from<0)from=i;
     name=speaker;to=i;
    }
    if(name!==block.name){
     block.name=name;badge.hidden=!name;badge.textContent=name;
     if(name){box.dataset.voice=name;box.dataset.speaker=name;box.dataset.origin='audio';}
     else{delete box.dataset.voice;delete box.dataset.speaker;box.dataset.origin='pending';}
    }
    if(name&&block.to!==to){
     block.to=to;
     badge.title='原声 '+name+' · '+format(list[from].start)+' 至 '+format(list[to].stop)+'，未播放部分待确认';
    }
   }
   for(const [key,block] of blocks)if(!next.has(key))block.box.remove();
   const first=!blocks.size;
   blocks=next;
   if(structural){
    if(first)indexTranscript(null,true);
    else{
     // Word identity and clocks are stable. Only the phrase parents can change.
     cues.length=0;for(const {box} of blocks.values())cues.push(box);
     for(const item of timed)if(item.chunk&&!item.chunk.isConnected)item.chunk=words[item.index].closest('.sense-chunk');
     update(true);
    }
   }
  }
  return {refresh};
 }
 function loadCaptions(rows,prepared=null,editing=false,native=false,voiceUpdate=false){
  if(!Array.isArray(rows)){tell('字幕格式不正确。');return;}
  let valid=rows.map((r,i)=>typeof r==='string'?{time:i,untimed:true,text:r}:r?.time==null?{...r,time:i,untimed:true}:r).filter(r=>Number.isFinite(r.time)&&r.time>=0&&typeof r.text==='string'&&r.text.trim()).sort((a,b)=>a.time-b.time);
  if(!valid.length){tell('没有读到可显示的文稿。');return;}
  if(!editing&&!prepared?.speech)speech?.cancel();
  untimed=valid.every(r=>r.untimed);
  if(!untimed)valid=valid.filter(r=>!r.untimed);
  button.disabled=untimed;byId('jump-current').disabled=untimed;
  setFollow(follow);
  if(!editing)nativeTranscript=!!native&&!prepared&&!untimed;
  if(!prepared&&!editing)try{localStorage.setItem(captionCacheKey,JSON.stringify({videoId,rows:valid,native:nativeTranscript}));}catch(e){tell('字幕可阅读，但本地存储已满。');}
  if(!editing){
   const signature=dialogue.fingerprint(valid);
   if(signature!==dialogueState.signature){
    dialogueHistory=[];dialogueState={signature,edits:{},names:{host:'主持人',guest:videoId==='YCmJGiEaUlU'?'Kevin Hart':'嘉宾',other:'其他说话人'}};
    try{const saved=JSON.parse(localStorage.getItem(dialogueKey)||'null');if(saved?.signature===signature&&saved.edits&&saved.names)dialogueState=saved;}catch(e){}
   }
   dialogueRows=valid.map(r=>({...r}));dialoguePrepared=prepared;
  }
  makeDialogueTools();
  byId('speaker-tools').hidden=!!prepared&&!prepared.speech;
  byId('undo-turn').disabled=!dialogueHistory.length;
  const reviewed=window.YTStudyCaptionCorrections.apply(dialogueRows,videoId);
  reviewed.rows=reviewed.rows.map((row,index)=>{const original=dialogueRows[index],edit=localTextEdits[JSON.stringify([original.time,original.text])];if(!edit||typeof edit.after!=='string'||!edit.after.trim())return row;reviewed.changes.push({time:original.time,before:original.text,after:edit.after,reason:'本视频的个人校对；原字幕保留'});return {...row,text:edit.after};});
  // A correction can change the word count. Keep other rows precisely timed.
  for(const r of reviewed.rows){
   if(!Array.isArray(r._ms))continue;
   const count=dialogue.tokens(r.text).length;
   if(count!==r._ms.length){if(!Number.isFinite(r.endMs)){delete r._ms;continue;}
    const start=r._ms[0],step=(r.endMs-start)/count;
    r._ms=Array.from({length:count},(_,i)=>Math.round(start+i*step));
   }
  }
  const playback=playbackRows(reviewed.rows);
  const timingNote=[
   playback.some(r=>r._cabinetTiming)?'09:06–09:39 已按原声校时。':'',
   playback.some(r=>r._screenCue)?'12 分钟附近已按画面字幕校时。':'',
   playback.some(r=>r._shortCue)?'其余匹配部分参考短字幕估算。':''
  ].join('');
  const notes=nativeTranscript?interviewReview(playback,videoId):null;
  replies=notes?.overlaps||[];
  const sourceRows=notes?.rows||playback;
  voice.setEligible(!untimed&&(!prepared||prepared.speech)&&sourceRows.some(r=>!r.speaker&&!r.nonSpeech&&!r.lesson));
  languageControl??=StudyLanguage.create(videoId,rerenderDialogue);
  if(nativeTranscript)languageControl.filter([],dialogueRows,prepared,new URLSearchParams(location.search).get('title')||'');
  const useReader=nativeTranscript&&voice.listening&&!prepared&&languageControl.current()==='en'&&
   !['dtzW1sokFkc','ZHFNlM0xG4U','xe3GmH-mBQI'].includes(videoId)&&
   !Object.keys(dialogueState.edits).length&&!notes?.turns.length&&
   !sourceRows.some(r=>r.speaker||r.lesson||r.nonSpeech||r.untimed||
    /(?:^|\s)(?:>>|»|—|–|-|\[?(?:speaker|说话人)\s*(?:[a-z]|\d+)\]?[：:]?|[a-z\d][：:])(?=\s|$)/i.test(r.text));
  const marks=useReader?[]:window.YTStudyVoice.align(sourceRows,voice.turns,notes?.turns||[],dialogueState.edits,voice.mapping);
  const marksKey=(useReader?'audio-reading:':'turns:')+JSON.stringify(marks);
  if(voiceUpdate&&lastVoiceMarks===marksKey)return;
  lastVoiceMarks=marksKey;
  liveReader=null;
  valid=dialogue.expand(useReader?estimateRhythm(sourceRows):sourceRows,dialogueState.edits,videoId,marks);
  valid=languageControl.filter(valid,dialogueRows,prepared,prepared?.title||new URLSearchParams(location.search).get('title')||'');
  byId('caption-corrections')?.remove();if(reviewed.changes.length){const details=document.createElement('details');details.id='caption-corrections';const summary=document.createElement('summary');summary.textContent='字幕勘误 · '+reviewed.changes.length+' 处';details.append(summary);for(const change of reviewed.changes){const item=document.createElement('p');item.textContent=format(change.time)+' · '+change.before+' → '+change.after+' · '+change.reason;details.append(item);}byId('recall-map').before(details);}

  const normal=t=>t.toLowerCase().replace(/^[^\w]+|[^\w]+$/g,'');
  const terms=new Map();
  for(const g of (prepared?.glossary||[]).slice().sort((a,b)=>b.text.length-a.text.length)){
   const parts=g.text.toLowerCase().split(' '),key=parts[0];
   if(!terms.has(key))terms.set(key,[]);
   terms.get(key).push({item:g,parts});
  }
  pane.classList.toggle("drill",!!prepared?.drill);
  pane.replaceChildren();cues.length=0;words.length=0;let section,p,lastSpeaker=null,paragraphWords=0;const seen=new Set();let expanded=null;
  const title=document.createElement('h2');title.textContent=(videoId==='ZHFNlM0xG4U'?'Asking Luxury Shoppers How They Got RICH! (Miami)':'')||prepared?.title||new URLSearchParams(location.search).get('title')||'Video Transcript';pane.append(title);
  const meta=document.createElement('p');meta.style.cssText='font:12px/1.6 system-ui;color:#666';meta.textContent=untimed?'无时间轴 · 可分色阅读，导入定时字幕后可跟随播放。':prepared?.drill&&prepared.acoustic?prepared.source+' · '+prepared.speaker_basis:prepared?.acoustic?'意群分色 · 按原声自动校时 · 说话人沿用原稿，交叠处可能有误。':prepared?prepared.source+' · '+prepared.speaker_basis:'按句块跟读 · 切换时间根据字幕估算。';pane.append(meta);
  if(prepared&&!untimed&&!prepared.drill)meta.textContent+=' 播放时按句块高亮。';
  if(replies.length)meta.textContent+=' 01:24–01:49 已核听，短插话单独标注。';
  if(valid.some(r=>r.basis==='text_inference'&&/^[A-I]$/.test(r.speaker)))meta.textContent+=' 「暂分」依据字幕，听到原声后更新。可在「更多工具」中调整。';
  if(!valid.length){meta.textContent='当前文稿没有识别到所选语言。请切换学习语言或导入该语言字幕。';indexTranscript();return;}
  const flow=!prepared?.drill&&languageControl.current()==='en';
  if(useReader&&flow){
   meta.textContent='按句块高亮 · 点击时间回听 · 按住 Option 或 Alt 点词校时';
   liveReader=mountReader(valid);
   liveReader.refresh();
   if(!voiceUpdate)tell(timingNote||'已载入文稿，播放时按句块高亮。');
   return;
  }
  const plan=flow&&videoId==='ZHFNlM0xG4U'?YTStudyChunks.review(videoId,valid.flatMap(row=>dialogue.tokens(row.text))):null;
  for(let index=0;index<valid.length;index++){
   const row=valid[index],speaker=row.speaker||'说话人待确认';
   const role=row.role||(/Mel Robbins|Chris Williamson|Scott D. Clary|主持人|^Host$|Interviewer/i.test(speaker)?'host':/Morgan Housel|Naval Ravikant|Grant Cardone|Kevin Hart|嘉宾|^Guest$/i.test(speaker)?'guest':'unknown');
   const previous=valid[index-1];
   const turnBreak=!section||row.lesson||section.dataset.role!==role||speaker!==lastSpeaker||
     speaker.includes('uncertain')||row.nonSpeech||previous?.nonSpeech||row._boundary||row._turn;
   const separate=flow
     ? row.untimed&&row._paragraph
     : row._paragraph||paragraphWords>=110||paragraphWords>=65&&/[.!?]["”']?$/.test(previous?.text.trim()||'')||
       section?.dataset.voice&&paragraphWords>=22&&paragraphWords+dialogue.tokens(row.text).length>58&&
       (dialogue.tokens(row.text).length>=10||valid[index+1]?.speaker===speaker);
   if(turnBreak||separate){
    paragraphWords=0;
    if(row.lesson&&row.lesson!==valid[index-1]?.lesson){
     const label=document.createElement('div');
     label.className='lesson-number';
     label.textContent='第 '+String(row.lesson).padStart(3,'0')+' 句';
     pane.append(label);
    }
    section=document.createElement('section');section.className='follow-cue dialogue-turn';if(flow)section.dataset.flow='en';section.dataset.role=role;section.dataset.speaker=speaker;section.dataset.time=String(row.time);const h=document.createElement('h3'),link=document.createElement('a');h.id='t-'+row.time+'-import-'+index;link.href='#';link.textContent=format(row.time);link.onclick=e=>{e.preventDefault();player.seekTo(row.time);setFollow(true);};const badge=document.createElement('span');badge.className='speaker-badge';badge.textContent=(role==='host'&&!speaker.startsWith('主持人')?'主持人 · ':role==='guest'&&speaker!=='嘉宾'?'嘉宾 · ':role==='other'&&speaker!=='其他说话人'?'其他人 · ':'')+speaker;if(!/归属未核|说话人待确认/.test(speaker)){
     if(/^[A-Z]$/.test(speaker)){
      section.dataset.voice=speaker;
      badge.textContent=speaker;
      badge.title='说话人 '+speaker+(row.basis==='audio'?'（本机原声识别）':row.basis==='text_inference'?'（根据文稿暂分）':'');
     }
     h.append(badge);
     if(row.basis==='user_confirmed')section.dataset.manual='true';
     if(videoId==='dtzW1sokFkc'&&nativeTranscript&&/^[AB]$/.test(speaker)){
      const label=document.createElement('span');label.className='voice-role';
      label.textContent=speaker==='A'?'采访者':'受访者';h.append(label);
     }
    }
    section.dataset.origin=row.basis;
    // Only a change in the evidence source may flow through the same
    // paragraph. Speech, manual splits, explicit labels and gaps stay separate.
    if(flow&&!plan&&(!prepared||prepared.speech)&&previous?.basis==='audio'&&
       row.basis==='text_inference'&&!row._boundary&&!row.nonSpeech&&
       (speaker===previous.speaker||speaker==='片段 · 归属未核')&&
       Math.abs(row.time-previous.time-previous._duration)<.35&&
       !/[.?!。！？]["”’']?$/.test(previous.text.trim())&&
       !/^(?:>>|[A-Z][:：]|Speaker \d+[:：])/.test(row.text.trim()))
     section.dataset.liveEdge='true';
    if(!row.untimed)h.append(link);
    const method=row.basis==='audio'?'原声':row.basis==='audio_uncertain'?'声音不清 · 待确认':
      row.basis==='listened'?'已核听':row.basis==='text_inference'&&/^[A-I]$/.test(speaker)?'暂分':'';
    if(method){const note=document.createElement('small');note.className='source-note';note.textContent=method;h.append(note);}
    if(row.basis==='user_confirmed'){const check=document.createElement('small');check.textContent='手动标注';h.append(check);}p=document.createElement('p');p.dir='auto';section.append(h,p);pane.append(section);cues.push(section);lastSpeaker=speaker;
   }
   const pieces=dialogue.displayWords(row),tokens=pieces.map(v=>v.text);
   const spans=tokens.map((token,i)=>{const span=document.createElement('span');span.className='spoken-word';if(!row.untimed){
     if(row.nonSpeech||(nativeTranscript&&/^\[(?:music|applause|laughter)\]$/i.test(token)))span.dataset.nonSpeech='true';
     if(nativeTranscript&&row._estimated)span.dataset.estimated=row._shortCue?'cue':'true';
     const stamp=pieces[i].ms;
     span.dataset.wordTime=String(stamp/1000);
     if(i===tokens.length-1&&!row.untimed&&row.endMs==null&&valid[index+1]?.time>row.time+row._duration+.2)span.dataset.speechEnd=String(row.time+row._duration);
     if(i===tokens.length-1&&row.endMs!=null&&(!row._ms||pieces[i].index+1===row._ms.length))span.dataset.speechEnd=String(row.endMs/1000);
    }
    if(/[a-z]-[a-z]/i.test(token))span.classList.add('hyphenated');
    span.dataset.sourceRow=String(row._row);span.dataset.sourceToken=String(pieces[i].index);span.textContent=token;words.push(span);return span;});
   paragraphWords+=tokens.length;
   for(let i=0;i<tokens.length;i++){
    const item=terms.get(normal(tokens[i]))?.find(g=>g.parts.every((part,n)=>normal(tokens[i+n]||'')===part))?.item;
    if(replies.length&&(pieces[i].ms===94780||pieces[i].ms===100020)&&p.childNodes.length)p.append(document.createElement('br'));
    if(!item){p.append(spans[i]);if(pieces[i].space)p.append(' ');continue;}
    const count=item.text.split(' ').length,first=!seen.has(item.text);seen.add(item.text);const trigger=document.createElement(count===1?'ruby':'u');trigger.className=count===1?'study-ipa':'study-phrase';trigger.tabIndex=0;trigger.setAttribute('role','button');for(let j=0;j<count;j++)trigger.append(spans[i+j],j<count-1?document.createTextNode(' '):document.createTextNode(''));let rt=null,note=null;
    if(first){if(count===1&&item.ipa){rt=document.createElement('rt');rt.textContent='/'+item.ipa+'/';rt.hidden=true;trigger.append(rt);}note=document.createElement('span');note.className='vocab-note';note.textContent='〔'+item.meaning+'〕';note.hidden=true;trigger.setAttribute('aria-expanded','false');}
    trigger.title='点击查看释义；此词暂未配可靠真人录音';
    const toggle=()=>{if(!note){tell(item.text+'〔'+item.meaning+'〕 · 暂未配真人录音');return;}const show=note.hidden;if(expanded&&expanded!==note){expanded.hidden=true;expanded.previousElementSibling?.querySelectorAll('rt').forEach(n=>n.hidden=true);expanded.previousElementSibling?.setAttribute('aria-expanded','false');}note.hidden=!show;if(rt)rt.hidden=!show;trigger.setAttribute('aria-expanded',String(show));expanded=show?note:null;setFollow(true);update(true);};trigger.onclick=toggle;trigger.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggle();}};p.append(trigger);if(note)p.append(note);p.append(document.createTextNode(' '));i+=count-1;
   }
  }
  if(valid.length&&prepared?.overview){
   const heading=document.createElement('h2');heading.textContent='Podcast Overview';const overview=document.createElement('p');overview.textContent=prepared.overview;pane.append(heading,overview);const h=document.createElement('h2');h.textContent='Practical Action Plan';pane.append(h);const ul=document.createElement('ol');for(const action of prepared.actions||[]){const li=document.createElement('li');li.textContent=action;ul.append(li);}pane.append(ul);
   const map=byId('recall-map');map.hidden=false;map.replaceChildren();const summary=document.createElement('summary');summary.textContent='回忆线索 · '+prepared.title;map.append(summary);const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;padding:8px 0';for(const [label,text] of prepared.recall||[]){const cell=document.createElement('div'),b=document.createElement('b'),p=document.createElement('p');b.textContent=label;p.textContent=text;cell.append(b,p);grid.append(cell);}map.append(grid);const prompt=document.createElement('p');prompt.textContent=prepared.output_prompt;map.append(prompt);
  }
  indexTranscript(plan);
  if(voiceUpdate)return;
  if(timingNote){tell(timingNote);return;}
  tell(untimed?'已按意群分色，文稿无时间轴。':prepared?.drill?'已按原声校时，每遍朗读独立高亮。':prepared?.acoustic?'已按原声校时，按句块自动跟随。':prepared?'学习稿已载入，句块切换时间为估算。':'字幕已读入，句块切换时间为估算。');
 }
 window.addEventListener('message',event=>{
  if(event.source!==parent||event.origin!=='https://www.youtube.com'||event.data?.channel!=='youtube-study-state-v1')return;
  const data=event.data;if(data.videoId!==videoId)return;
  if(data.type?.startsWith?.('voice-')){voice.handle(data);return;}
  if(data.type==='time'){
   if(browsing&&data.seeking&&!readingBusy())setFollow(true);
   voice.playback(data);syncCaption(data);if(!data.ad)speech?.wait();remoteTime=Number(data.time)||0;remoteState=data.paused?2:1;ready=!data.ad;
   const message=data.ad?'广告播放中，暂停文稿跟随':remoteState===1?'正在播放 · 同步跟读':'已暂停';
   if(status.textContent!==message)status.textContent=message;
   const play=byId('toggle-play'),action=data.paused?'播放':'暂停';
   if(play.textContent!==action)play.textContent=action;
   if(data.ad){stopMotion();activate(null);showReplies(-1);}else update(!!data.seeking);}
  if(data.type==='captions'&&data.verifiedBinding===true&&videoId!=='Ai4iNmW2A1c'&&!chmTranscriptLoaded&&!library[videoId])loadCaptions(data.rows||[],null,false,data.source==='YouTube native transcript');
  if(data.type==='notice'){if(/未能自动读取/.test(data.text))speech?.missing();else tell(data.text);}
 });
 byId('import-captions-button').onclick=()=>byId('import-captions').click();
 byId('import-captions').onchange=async e=>{const file=e.target.files[0];if(!file)return;if(file.size>5000000){tell('字幕文件请小于 5 MB。');return;}try{const text=await file.text();const data=file.name.toLowerCase().match(/\.json3?$/)?JSON.parse(text):loadCaptionText(text);if(data.videoId&&data.videoId!==videoId){tell('该对话文件属于其他视频，未导入。');return;}loadCaptions(Array.isArray(data)?data:Array.isArray(data.events)?dialogue.json3(data.events):data.rows);}catch(e){tell('字幕格式无法读取，请使用 TXT、SRT、VTT 或 JSON。');}};
 byId('read-youtube-captions').onclick=()=>command('captions');
 makeDialogueTools();
 if(videoId==='Ai4iNmW2A1c'&&!library[videoId]){
  for(const cue of cues){const h=cue.querySelector('h3');if(!h)continue;const name=h.textContent.replace(/^\s*\[?[\d:]+\]?\s*/, '').trim();const role=/Mel Robbins/.test(name)?'host':/Morgan Housel/.test(name)?'guest':'unknown';cue.classList.add('dialogue-turn');cue.dataset.role=role;cue.dataset.speaker=name;const a=h.querySelector('a');const badge=document.createElement('span');badge.className='speaker-badge';badge.textContent=(role==='host'?'主持人 · ':role==='guest'?'嘉宾 · ':'')+name;h.replaceChildren(badge);if(a)h.append(a);}
 }
 if(videoId!=='Ai4iNmW2A1c'){byId('recall-map').hidden=true;pane.replaceChildren();cues.length=0;words.length=0;const empty=document.createElement('p');empty.textContent='正在查找字幕。没有字幕时将使用本机语音识别，生成原声文稿。';pane.append(empty);}
 command('ready');
 if(videoId==='SXSJzWxh0yo' && window.YTStudyCHMTranscript){
  pane.innerHTML=window.YTStudyCHMTranscript;
  chmTranscriptLoaded=true;
  words.push(...pane.querySelectorAll('[data-word-time]'));
  
  pane.addEventListener('click', event=>{
   const timestamp=event.target.closest('[data-chm-seek]');
   if(!timestamp)return;
   event.preventDefault();
   setFollow(true);
   command('seek', Number(timestamp.dataset.chmSeek));
  });

 }else if(library[videoId])loadCaptions(library[videoId].rows,library[videoId]);
 else if(videoId!=='Ai4iNmW2A1c'){
  let saved;
  try{saved=JSON.parse(localStorage.getItem(captionCacheKey)||'null')}catch{}
  if(saved?.videoId===videoId&&Array.isArray(saved.rows)&&saved.rows.length){
   if(saved.speech)renderSpeech(saved.rows,saved.language);
   else{
    // Older YouTube panel caches contain only {time,text}. Leave imported
    // timestamps, especially precise and manually marked tracks, untouched.
    const legacy=saved.native===undefined&&saved.rows.every(r=>r&&Number.isInteger(r.time)&&typeof r.text==='string'&&Object.keys(r).length===2);
    loadCaptions(saved.rows,null,false,saved.native===true||legacy);
   }
  }else{
   speech=studySpeech({videoId,pane,clock:()=>remoteTime,render:renderSpeech,cacheKey:captionCacheKey});
   command('auto-captions');
  }
 }
 if(chmTranscriptLoaded||videoId==='Ai4iNmW2A1c'&&!library[videoId])indexTranscript();

})();

(()=>{
 let openEntry=null;
 document.querySelectorAll('#follow-transcript rt').forEach(rt=>rt.hidden=true);
 document.querySelectorAll('#follow-transcript .vocab-note').forEach((note,i)=>{
  let trigger=note.previousElementSibling;
  if(!trigger||trigger.onclick)return;
  if(!trigger.matches('.study-ipa,.study-phrase'))trigger=trigger.querySelector('.study-ipa,.study-phrase')||trigger;
  note.hidden=true;note.id='inline-gloss-'+i;
  trigger.tabIndex=0;trigger.setAttribute('role','button');trigger.setAttribute('aria-controls',note.id);trigger.setAttribute('aria-expanded','false');
  const phonetics=[...trigger.querySelectorAll('rt')];
  const entry={setOpen(show){note.hidden=!show;phonetics.forEach(rt=>rt.hidden=!show);trigger.setAttribute('aria-expanded',String(show));}};
  function toggle(){
   const show=note.hidden;
   if(openEntry&&openEntry!==entry)openEntry.setOpen(false);
   entry.setOpen(show);openEntry=show?entry:null;
   window.dispatchEvent(new Event('study-gloss-change'));
  }
  trigger.addEventListener('click',toggle);
  trigger.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();toggle();}});
 });
})();

(()=>{const bar=document.querySelector('.controls');if(!bar)return;for(const id of ['hide-transcript','mark-listening']){const b=document.getElementById(id);if(b)bar.append(b);}const toggle=document.createElement('button');toggle.id='toggle-study-tools';toggle.textContent='更多工具';toggle.setAttribute('aria-expanded','false');toggle.onclick=()=>{const open=document.body.classList.toggle('tools-expanded');toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'收起工具':'更多工具';window.dispatchEvent(new Event('resize'));};bar.append(toggle);
const font=document.createElement('input');font.type='range';font.min=16;font.max=38;font.value=localStorage.getItem('study-font-size')||21;font.setAttribute('aria-label','文稿字号');font.style.width='65px';const label=document.createElement('label');label.textContent='字号 ';label.append(font);bar.append(label,document.querySelector('.pair-control'),document.getElementById('voice-status'),document.getElementById('play-clock'));const apply=()=>document.documentElement.style.setProperty('--reader-font',font.value+'px');font.oninput=()=>{apply();window.dispatchEvent(new Event('resize'));};font.onchange=()=>{localStorage.setItem('study-font-size',font.value);window.dispatchEvent(new Event('resize'));};apply();})();

(()=>{
 const panel=document.getElementById('follow-transcript');if(!panel)return;
 localStorage.removeItem('study-auto-eudic');
 const box=document.createElement('aside');box.id='eudic-selection-card';box.hidden=true;box.setAttribute('role','dialog');box.setAttribute('aria-label','原位中文释义');document.body.append(box);
 const dictionary=window.STUDY_QUICK_DICTIONARY||{};
 // Curated complete meanings take priority over incomplete online text.
 Object.assign(dictionary,{copycat:{...dictionary.copycat,meaning:'模仿者'},opportunity:{...dictionary.opportunity,meaning:'机会'},opportunities:{...dictionary.opportunities,meaning:'机会'}});let cache={};try{cache=JSON.parse(localStorage.getItem('study-eudic-parsed-v1')||'{}');}catch(e){}let requestId=0,playingAudio=null,activeRect=null;
 const close=()=>{box.hidden=true;activeRect=null;requestId++;if(playingAudio)playingAudio.pause();};
 document.addEventListener('pointermove',e=>{if(box.hidden||!activeRect)return;const b=box.getBoundingClientRect(),r=activeRect;const within=(rect,pad=4)=>e.clientX>=rect.left-pad&&e.clientX<=rect.right+pad&&e.clientY>=rect.top-pad&&e.clientY<=rect.bottom+pad;const bridge={left:Math.max(r.left,b.left),right:Math.min(r.right,b.right),top:Math.min(r.bottom,b.bottom),bottom:Math.max(r.top,b.top)};if(!within(r)&&!within(b)&&!within(bridge))close();},{passive:true});
 document.addEventListener('mouseleave',close);
 const saveEntry=(word,entry)=>{delete cache[word];cache[word]=entry;const keys=Object.keys(cache);while(keys.length>200)delete cache[keys.shift()];try{localStorage.setItem('study-eudic-parsed-v1',JSON.stringify(cache));}catch(e){}};
 const key=t=>t.trim().replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g,'').replace(/\s+/g,' ').toLowerCase();
 // Resolve only supported contextual senses; never present the first dictionary sense as certain.
 function contextualMeaning(word,context){
  const t=context.toLowerCase();
  if(/^copycats?$/.test(word))return '模仿者';
  if(/^opportunit(?:y|ies)$/.test(word)&&/jump on|seize|take advantage|spot|miss|business/.test(t))return '机会';
  if(/^exhaust(?:s|ed|ing)?$/.test(word)){
   if(/market(?:place)?|opportunit|possibilit|option/.test(t))return /market/.test(t)?'充分开发（市场潜力）':'用尽（机会或办法）';
   if(/fuel|suppl|resource|money|energy/.test(t))return '耗尽';
   if(/feel|felt|tired|physically|mentally/.test(t))return '使疲惫不堪';
  }
  if(/^address(?:es|ed|ing)?$/.test(word)&&/problem|issue|concern|challenge/.test(t))return '处理（问题）';
  if(/^interest$/.test(word)&&/loan|bank|rate|debt/.test(t))return '利息';
  if(/^capital$/.test(word)&&/invest|business|fund|money/.test(t))return '资本';
  if(/^return(?:s)?$/.test(word)&&/invest|portfolio|stock|annual/.test(t))return '投资回报';
  if(/^utility$/.test(word)&&/status|lifestyle|house|car/.test(t))return '实用价值';
  return '';
 }
 function conciseMeaning(meaning){
  const clean=(meaning||'').replace(/〔|〕/g,'').replace(/^(?:[a-z]+\.\s*)+/i,'').trim();
  // A dictionary synonym list does not itself imply unresolved contextual ambiguity.
  const first=clean.split(/[；;、，,]/).map(t=>t.trim()).find(t=>/[\u4e00-\u9fff]{2}/.test(t));
  return first&&first.length<35?first:'';
 }
 function parseMeaning(html){
  const doc=new DOMParser().parseFromString(html,'text/html');doc.querySelectorAll('script,style,nav,header,footer').forEach(n=>n.remove());
  const root=doc.querySelector('#ExpFCchild')||doc.querySelector('#ExpFCChild')||doc.querySelector('#expDiv')||doc.querySelector('.expDiv')||doc.querySelector('.exp');
  const incomplete=!!root?.querySelector('img');
  let lines=root?[...root.querySelectorAll('li')].map(n=>n.textContent.trim()).filter(t=>/[\u4e00-\u9fff]/.test(t)&&t.length<260):[];
  if(!lines.length&&root){const t=root.textContent.replace(/\s+/g,' ').trim();if(/[\u4e00-\u9fff]/.test(t)&&t.length<600)lines=[t];}
  const voices=[...doc.querySelectorAll('.phonitic-line a[title="真人发音"]')].map(a=>({label:a.textContent.trim(),url:'https://api.frdic.com/api/v2/speech/speakweb?'+a.getAttribute('data-rel')}));
  return {meaning:incomplete?'':[...new Set(lines)].slice(0,3).join('；').slice(0,360),voices,incomplete};
 }
 const show=async()=>{const s=getSelection();if(!s?.rangeCount||s.isCollapsed)return;const range=s.getRangeAt(0);if(!panel.contains(range.commonAncestorContainer))return;const raw=s.toString().trim(),word=key(raw);if(!word||word.length>100||word.split(' ').length>8||!/^[a-zA-Z\s’'\-]+$/.test(word))return;
  const paragraph=range.startContainer?.parentElement?.closest('p')||range.commonAncestorContainer?.parentElement?.closest('p');
  let context=paragraph?.textContent||'';try{const before=range.cloneRange();before.selectNodeContents(paragraph);before.setEnd(range.startContainer,range.startOffset);const index=before.toString().length;context=context.slice(Math.max(0,index-140),index+raw.length+180);}catch(e){}
  const contextual=contextualMeaning(word,context);
  document.dispatchEvent(new Event('study-lookup-open'));
  const token=++requestId,r=range.getBoundingClientRect();box.replaceChildren();const strong=document.createElement('strong');strong.textContent=raw;const note=document.createElement('p');const source=document.createElement('small');source.textContent='欧路在线词典';const dismiss=document.createElement('button');dismiss.className='lookup-close';dismiss.textContent='×';dismiss.setAttribute('aria-label','关闭词义');dismiss.title='关闭（Esc）';dismiss.onclick=e=>{e.stopPropagation();close();getSelection()?.removeAllRanges();};box.append(strong,dismiss,note,source);
  const position=()=>{box.style.left=Math.max(8,Math.min(r.left,innerWidth-310))+'px';box.style.top=Math.max(8,r.top-box.offsetHeight-8>=8?r.top-box.offsetHeight-8:Math.min(r.bottom+8,innerHeight-box.offsetHeight-8))+'px';};
  const localMeaning=conciseMeaning(dictionary[word]?.meaning);const known=contextual||localMeaning||(!cache[word]?.incomplete&&conciseMeaning(cache[word]?.meaning));note.textContent=known||'正在核对词义…';source.textContent=contextual?'本句释义 · 录音来自欧路':known?'简明释义':'欧路在线词典';activeRect=r;box.hidden=false;position();
  const audioArea=document.createElement('div');box.append(audioArea);const addVoices=voices=>{voices=(voices||[]).filter(v=>/^(英|美)/.test(v.label));audioArea.replaceChildren();if(!voices?.length){audioArea.textContent='暂未找到可靠录音';return;}for(const voice of voices){const b=document.createElement('button');b.textContent='▶ '+voice.label;b.onclick=()=>{if(playingAudio)playingAudio.pause();playingAudio=new Audio(voice.url);playingAudio.playbackRate=1;playingAudio.play().catch(()=>{b.textContent='录音暂不可用';});};audioArea.append(b);}position();};
  const local=dictionary[word]?.audio;if(local){addVoices([{label:'英式词典录音',url:local}]);if(known)return;}else if(cache[word]){addVoices(cache[word].voices);if(!known)note.textContent='词义暂未获取完整，请重新查询。';return;}else audioArea.textContent='正在查找词典录音…';
  try{const result=await chrome.runtime.sendMessage({type:'eudic-lookup',word});const entry=result?.html?parseMeaning(result.html):null;if(entry?.meaning)saveEntry(word,entry);if(token!==requestId)return;if(entry?.meaning){note.textContent=contextual||localMeaning||conciseMeaning(entry.meaning)||known||'词义暂未获取完整，请重新查询。';source.textContent=contextual?'本句释义 · 录音来自欧路':'简明释义';}else if(!known)note.textContent=result?.error||'暂未获取完整释义。';if(!local)addVoices(entry?.voices);position();}catch(e){if(token===requestId&&!known)note.textContent='查询暂不可用，请刷新后重试。';}
 };
 panel.addEventListener('mouseup',show);panel.addEventListener('keyup',e=>{if(e.key==='Shift')show();});
 box.addEventListener('mousedown',e=>e.preventDefault());document.addEventListener('pointerdown',e=>{if(!box.contains(e.target))close();});panel.addEventListener('wheel',close,{passive:true});document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
})();
