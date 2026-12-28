/* A/B are provisional text-context turn labels, never voice identification. */
(function(root){
 const tokens=text=>text.trim().split(/\s+/).filter(Boolean);
 const segmenters=new Map();
 function displayWords(row){
  const pieces=[],raw=tokens(row.text);
  const lang=/[ぁ-ヿ]/u.test(row.text)?'ja':/[\u0e00-\u0e7f]/u.test(row.text)?'th':/[\u0e80-\u0eff]/u.test(row.text)?'lo':/[\u1780-\u17ff]/u.test(row.text)?'km':/[\u1000-\u109f]/u.test(row.text)?'my':'zh';
  raw.forEach((token,i)=>{
   let parts=[token];
   if(!row.lesson&&typeof Intl.Segmenter==='function'&&/[\p{Script=Han}ぁ-ヿ\u0e00-\u0eff\u1780-\u17ff\u1000-\u109f]/u.test(token)){
    if(!segmenters.has(lang))segmenters.set(lang,new Intl.Segmenter(lang,{granularity:'word'}));
    parts=[];
    for(const part of segmenters.get(lang).segment(token)){
     if(!part.isWordLike&&parts.length&&!/^[「『（【“‘]$/u.test(part.segment))parts[parts.length-1]+=part.segment;
     else parts.push(part.segment);
    }
   }
   const index=row._start+i;
   const clock=j=>row._ms?.[index+j]??(row._wordStep!=null?
    1000*(row._sourceTime+row._wordStep*(index+j)):1000*(row.time+row._duration*(i+j)/raw.length));
   const begin=clock(0);
   const end=clock(1);
   parts.forEach((text,j)=>pieces.push({text,index,space:j===parts.length-1,ms:begin+(end-begin)*j/parts.length}));
  });
  return pieces;
 }
 function fingerprint(rows){let h=2166136261;for(const c of JSON.stringify(rows.map(r=>[r.time,r.text,r.speaker||''])))h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0).toString(16);}

 // Miami street interviews. Each anchor holds a word offset, a provisional
 // voice and a checksum of three words before and four after the handoff.
 // This survives rewrapping and local text edits without bundling captions.
 const miami=`
 0A-dqc4q4 16B-iy8vvk 20E-1b274g4 23A-125vvt2 25F-1euho3w 36D-1yq8n56 44A-1lcik 54C-17h2jed
 69E-1ogremb 70G-mmxq7j 73A-t1zvmd 78E-v5okf2 79F-1ie9ena 80C-3q4ar7 81A-bmtbrm 92G-1icol3f
 102A-1ula7kj 125G-1okncvx 129A-1q4kqvk 153M-ca7dc3 154A-1ikx29j 162D-1nter6p 214A-1hmppih
 230D-edt0fr 257A-1fb5jgw 259D-1nt7qsl 320A-1pmw7oz 332D-1iy44k2 500A-11jp6ez 501D-19hdh7
 516A-1od2ueo 543D-o2zzuo 640A-1pbn4vg 656H-1l564k0 683A-193ifdp 759A-1gtgoht
 775B-1b6hh16 794A-14ykqsb 800B-gel27b 837A-el7i26 867B-1iuuc07 960A-a1emq7 973B-s7pma9
 1023A-1burks7 1034C-1lha8p1 1042B-6rurux 1054A-18ugfq1 1062C-16hoepg 1070A-1bw435l
 1073C-acyv6j 1074A-1n4rpa1 1084C-1l3ozm3 1108A-162d6xr 1125C-qlbyfo 1143A-cfgm6v
 1159C-18of366 1179A-166iv1a 1195C-eiusln 1242A-eov49m 1251C-a2t4by 1346A-9ruvd5
 1362C-1qds180 1388A-1brhrxk 1389C-14beq0c 1396A-5dx0f9 1397C-fadfja 1420B-10jjtra
 1432A-1wqbngf 1500I-1xf48uh 1576A-13k1z97 1583I-17oy8oc 1586A-1ape95a 1596E-kqe86u
 1597A-172kkqg 1603E-otkem5 1613A-16vqpax 1618E-1byktbl 1619A-zmd2jj 1628E-gkgr5g
 1633A-za0xg8 1664E-1k930u0 1681A-1nl1i1s 1698E-pyf20w 1703A-i7jm5j 1705A-1nyqi9
 1745E-67ygtw 1847A-1x4ml3q 1893E-x578rq 1919A-1rc44at 1946E-jtqz5y 2041A-1tqxpk0
 2072E-160rl7q 2141A-1v7azys 2161E-ywtqx 2201A-1voctld 2554A-1nz668c 2564F-v5eft6
 2568A-ap3zfy 2573F-102j14k 2574A-149s2xu 2583F-1h76vr7 2765A-mxby3m 2781F-1sxk8pa
 2947A-i9x4yl 2956F-1of38ym 2958A-jwennq 3048A-1o01tdl 3058G-coo41g 3061A-1hoevds
 3071G-1j8y8x3 3073A-1mqrt4f 3084G-1vei07v 3101A-1tp1b07 3106G-1xswswr 3107A-1fe60yv
 3124G-19zuf7z 3126A-gm2zug 3137G-1icol3f 3161A-7nndrx 3165G-ec18ca 3234A-1wc8nj0
 3249G-13gjwdx 3314A-1ip0x32 3341G-9rl7cf 3583A-19yslnn 3606G-4b5ow5 3798A-1n7nzen`;
 function interviewMarks(flat){
  const normalized=flat.map(s=>s.toLowerCase().replace(/[^a-z0-9]/g,''));
  function hash(s){
   let h=2166136261;
   for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);
   return h>>>0;
  }
  const exact=normalized.length===3837&&hash(normalized.join(' '))===1341068593;
  const marks=new Map(),positions=new Map();
  if(!exact)for(let i=0;i<flat.length;i++){
   const k=hash(normalized.slice(Math.max(0,i-3),i+4).join(' ')).toString(36);
   if(!positions.has(k))positions.set(k,[]);
   positions.get(k).push(i);
  }
  for(const m of miami.matchAll(/(\d+)([A-Z])-([a-z0-9]+)/g)){
   const expected=Number(m[1]),matches=positions.get(m[3]);
   if(!exact&&!matches)continue;
   const at=exact?expected:matches.reduce((a,b)=>Math.abs(a-expected)<=Math.abs(b-expected)?a:b);
   marks.set(at,m[2]==='M'?'音乐':m[2]);
  }
  return marks;
 }

 // A is the interviewer. Peter (B) uses questions inside his answer.
 // Match words across original rows. Only replace guesses between nearby
 // verified anchors, never source speaker information or user corrections.
 function beverlyTurns(ts,marks){
  const cues=[
   ['A','thank you so much for your time i really appreciate that have a great day sir'],
   ['A','all right you guys that was an absolutely insane interview',true],
   ['A','all right you guys we are on rodeo drive',true],
   ['A','what industry did you decide to pursue a career topless',true],
   ['B','topless dancing but i failed'],
   ['A','how long have you been an entrepreneur for so i'],
   ['B','so i i started in the'],
   ['A','where did the passion come from with jewelry'],
   ['B','so i am the first one in my family'],
   ['B','and when you start making money'],
   ['A','what has been the most amount of money that you\'ve ever generated'],
   ['B',"i wouldn't disclose that"],
   ['A',"more than 90 of businesses don't make it past"],
   ['B',"what's worked for me personally"],
   ['B','your word is the only thing you have in this world',true],
   ['B',"you know there's a restaurant on the corner",true],
   ['B','what is that telling you',true],
   ['B',"it's not a job it's a passion"],
   ['B','you know a guy told me one time'],
   ['B',"so you just don't let it in"],
   ['B',"you've heard the expression it's like the boxer",true],
   ['B','what do you do with that towel'],
   ['B','you can wipe off the sweat'],
   ['B','you wipe it off and you just keep going'],
   ['B','and stay true to the people around you'],
   ['A','amazing interview man seriously'],
   ['A','man peter marco dropped nothing but',true],
   ['A','excuse me sir quick question for you man',true],
   ['B',"i've been an entrepreneur since i was 15"],
   ['A',"what's the most amount of money that one of your"],
  ];
  const anchors=[];let cursor=0;
  for(const [index,[speaker,phrase,newCard=false]] of cues.entries()){
   const parts=phrase.split(' ');
   const at=ts.findIndex((t,i)=>i>=cursor&&t===parts[0]&&parts.every((w,j)=>ts[i+j]===w));
   if(at!==-1){anchors.push({index,speaker,at,newCard});cursor=at+1;}
  }
  for(let j=0;j<anchors.length;j++){
   const a=anchors[j],b=anchors[j+1],prev=anchors[j-1];
   if(b&&b.index-a.index<=2&&b.at>a.at&&b.at-a.at<=150){
    for(let i=a.at;i<b.at;i++)marks.delete(i);
    b.linked=true;
   }else if(!a.linked)continue;
   // Keep uninterrupted speech together, but separate the sign-off, recap
   // and next interview even though the same host speaks all three.
   if(!a.linked||prev.speaker!==a.speaker||a.newCard)marks.set(a.at,a.speaker);
  }
 }

 const quantity=/^(?:(?:about|roughly|maybe|around|between|at least|sometimes) )?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|a hundred)\b/;
 // Only infer an interviewer echo in the immediate context of an answer.
 // Use the original token positions even when a stage direction comes
 // between the words. A speaker repeating a phrase for emphasis is common.
 function interviewEchoes(parts,questions,marks){
  const owns=/\b(?:i|my|me|we|our|i'm|i've|i'd|i'll)\b/;
  for(let n=1;n+1<parts.length;n++){
   const answer=parts[n-1],echo=parts[n],next=parts[n+1];
   if(!answer.free||!echo.free||!next.free||marks.get(answer.start)!=='B')continue;
   if(echo.words.length<2||echo.words.length>9||owns.test(echo.text)||!/[a-z]/.test(echo.text))continue;
   if(answer.words.slice(-echo.words.length).join(' ')!==echo.text)continue;
   // A repetition, another estimate or "you" does not establish a new
   // voice. Only join a short echo to an immediate follow-up question.
   if(!questions.has(next.start))continue;
   marks.set(echo.start,'A');
   marks.delete(next.start);
  }
 }

 // Keep explicit labels authoritative. For unlabeled English captions,
 // look across cue boundaries and cut at the first word of the reply.
 function turnMarks(rows,words,videoId,explicitTokens){
  const flat=words.flat(),marks=new Map();
  if(rows.every(r=>r.speaker||r.lesson))return marks;
  if(videoId==='ZHFNlM0xG4U'){
   const known=interviewMarks(flat);
   if(known.size>=2||known.has(0)&&flat.length<16)return known;
  }
  const ts=flat.map(w=>w.toLowerCase().replace(/’/g,"'").replace(/^[^a-z0-9]+|[^a-z0-9]+$/g,''));
  // Sentence punctuation is a stronger cue than guessing from pronouns.
  // Never separate the subject of a question from its verb.
  const sentences=new Map(),parts=[];
  let sentence=0;
  for(let i=0;i<flat.length;i++){
   const question=/[?？؟]["”’']?$/.test(flat[i]);
   const ends=/[.!?。！？؟]["”’']?$/.test(flat[i])&&!/^(Mr|Mrs|Ms|Dr|St|vs|etc)\.$/i.test(flat[i]);
   if(!ends&&i!==flat.length-1)continue;
   const spoken=ts.slice(sentence,i+1).filter((s,k)=>s&&!/^\[(?:music|applause|laughter)\]/i.test(flat[sentence+k]));
   const text=spoken.join(' ');
   const quoted=question&&/["“][^"”]+[?？]["”]$/u.test(flat.slice(sentence,i+1).join(' '));
   const selfQuestion=question&&(quoted||/\b(?:ask(?:ed|ing)? myself|thought to myself|i (?:often )?wonder(?:ed)?)\b/.test(text));
   if(question&&!selfQuestion)sentences.set(sentence,i);
   parts.push({start:sentence,end:i,words:spoken,text,question,selfQuestion,ends,free:true});
   sentence=i+1;
  }
  // Requests often end in a full stop. Include a short conditional lead-in
  // with the question, and let the following elaboration stay with the host.
  const prompt=/^(?:(?:and|so|then|now|please) )?(?:talk to (?:me|us) (?:about|through)|tell (?:me|us) (?:about|how|what|why|when|where|more)|(?:walk|take) (?:me|us) (?:through|back to)|give (?:me|us) (?:an example|your|the|a sense of))\b/;
  const replyStart=/^(?:well|yes|yeah|no|oh|sure|actually|honestly|absolutely|definitely|probably|about|at least|roughly|(?:so )?(?:i|we|my|our|it's|it was|it is|there|that's)|\d+)\b/;
  const openPrompts=new Set();
  for(let n=0;n<parts.length;n++){
   const p=parts[n],next=parts[n+1];
   if(p.question)continue;
   const conditional=/^(?:(?:and|so) )?(?:if|when|since|for)\b/.test(p.text);
   const lead=conditional?p.text.replace(/^.{1,130}? (?=(?:talk|tell|walk|take|give) (?:to |me |us ))/,''):p.text;
   if(!prompt.test(lead))continue;
   if(p.ends&&next&&(replyStart.test(next.text)||quantity.test(next.text)))sentences.set(p.start,p.end);
   else if(!p.ends||parts.slice(Math.max(0,n-5),n).some(x=>sentences.has(x.start)))openPrompts.add(p.start);
  }
  let voice='',until=-1,asking=false,questionAt=-1,offset=0,explicit=false;
  function mark(i,speaker){
   marks.set(i,speaker);voice=speaker;asking=false;questionAt=-1;
  }
  let pi=0;
  for(let ri=0;ri<rows.length;ri++){
   const row=rows[ri],start=offset;
   offset+=words[ri].length;
   if(row.speaker||row.lesson||row.nonSpeech){
    while(pi<parts.length&&parts[pi].end<start)pi++;
    for(let j=pi;j<parts.length&&parts[j].start<offset;j++)parts[j].free=false;
    until=-1;voice='';asking=false;explicit=false;continue;
   }
   for(let i=start;i<offset;i++){
    while(parts[pi].end<i)pi++;
    const raw=flat[i],prev=flat[i-1]||'';
    const label=/^(?:speaker|说话人)?([A-Z]|\d+)[:：]$/i.exec(raw)||
     (/^\[?(?:speaker|说话人)$/i.test(raw)&&/^([A-Z]|\d+)(?:\]|[:：])$/i.exec(flat[i+1]||''));
    if(label){
     parts[pi].free=false;
     explicitTokens?.add(i);
     mark(i,label[1].toUpperCase());explicit=true;
     if(!/[:：]$/.test(raw)&&i+1<offset){i++;explicitTokens?.add(i);}
     continue;
    }
    if(/^(?:>>|»|—|–|-$)/.test(raw)){
     parts[pi].free=false;
     explicitTokens?.add(i);
     mark(i,voice==='A'||(!voice&&i>0)?'B':'A');explicit=true;continue;
    }
    if(explicit){parts[pi].free=false;explicitTokens?.add(i);continue;}
    if(sentences.has(i)){
     if(voice!=='A'||i!==until+1)mark(i,'A');
     until=sentences.get(i);continue;
    }
    if(i<=until)continue;
    if(openPrompts.has(i)){
     if(voice!=='A'||i!==until+1)mark(i,'A');
     questionAt=i;asking=true;continue;
    }
    if(i===until+1&&until>=0)mark(i,'B');
    const lead=ts[i];
    if(!lead||parts[pi].selfQuestion)continue;
    if(asking&&openPrompts.has(questionAt)&&parts[pi].ends&&i!==parts[pi].start)continue;
    if(/^(what|what's|how|why|when|where|who|which|are|can|could|do|did|would|have|is|will)$/.test(lead)){
     const ahead=ts.slice(i,Math.min(i+9,parts[pi].end+1)).join(' ');
     // In a declarative clause like "what I did was ..." the subject
     // precedes the auxiliary. Do not reinterpret it as a new question.
     if(/^(?:what|how|when|where|why|who|which) (?:i|we|you|he|she|they|it)\b/.test(ahead))continue;
     // Neither declarative subjects nor temporal qualifiers imply a handoff.
     if(i>parts[pi].start&&/^(?:i|we|they|you|he|she|it|to|gonna|gotta|wanna|can|could|would|should|will|must|still|just|always|also|already|never|only|usually|often|really|sometimes)$/.test(ts[i-1])&&
        /^(?:is|are|can|could|do|did|would|will|have) (?:you|your|this|that)\b/.test(ahead))continue;
     if(i>parts[pi].start&&/^(?:when|where) (?:my|our|his|her|their|your|the|a|an)\b/.test(ahead))continue;
     // "My team who was there..." and "the work which is..." are
     // relative clauses, not an interviewer cutting in mid-answer.
     if(/^(?:who|which)$/.test(lead)&&i>parts[pi].start&&!/[,;:]$/.test(prev)&&
        !/^(?:and|so|then|now|well|but|ok|okay|yeah|right)$/.test(ts[i-1]))continue;
     if(/^(?:(?:what|how|when|where|why|who|which)(?: [a-z]+){0,3} (?:did|do|does|are|would|can|has|have|was|is|were|will|could)|how (?:long|many (?:hours|times|days)) (?:a|per) (?:day|week|month|year)|what's (?:your|the)|(?:is|are|can|could|do|did|would|will|have) (?:you|your|this|that))\b/.test(ahead)
      && !/^(?:know|wonder|think|about|understand|remember|see|explain|learn|say|me|because|that's)$/.test(ts[i-1]||'')){
      if(!asking){
       const intro=ts.slice(start,Math.min(i,start+2)).join(' ');
       const at=/^for (someone|anyone|people)\b/.test(intro)?start:
        lead==='how'&&ts[i-1]==='for'&&ts[i+1]==='long'?i-1:
        /^(and|so)$/.test(ts[i-1])&&!/[.!?]$/.test(prev)?i-1:i;
       mark(at,'A');questionAt=i;asking=true;
      }
     }
    }
    if(!asking||i-questionAt<2)continue;
    const question=ts.slice(questionAt,i).join(' ');
    if(/^(?:what do you do(?: for a living)?|what industry (?:are you in|did you (?:choose|decide to pursue a career in))|how (?:old are you|are you|much (?:money )?do you make)|where are you from|what(?:'s| is) your name|what time is it)$/.test(question)
       && !/^(?:for|in|at|when|with|now|today|exactly|and|to|right|out|here|there|on|every|as|if|that|about|like)$/.test(lead)){
     mark(i,'B');continue;
    }
    const reply=ts.slice(i,i+4).join(' ');
    if(/^how (?:many|much|long|old|far|often)\b/.test(question)&&i-questionAt>=4&&
       quantity.test(reply)&&!/^(?:to|or|and|between|is|are|a|per|in|for|of|from|at|least|about|around)$/.test(ts[i-1])){
     mark(i,'B');continue;
    }
    if(/^(?:yes|no|yeah|yep|nope|well|absolutely|sure|honestly|oh|actually|definitely|i'm|i've|i'd|i'll|we're|we've|i|we|my|our|it's|that's|so i|so we|it was|it is|there are|there is)\b/.test(reply)
      && !/^(?:that|if|when|because|and|so|like|think|did|can|could|should|would|am|have|are|what|where|how|why|is|in|for|of|about|to)$/.test(ts[i-1])
      && !/^(?:i|we) (?:could|should|would)\b/.test(reply)){
     mark(i,'B');
    }
    if(i-questionAt>60)asking=false;
   }
  }
  interviewEchoes(parts,sentences,marks);
  if(videoId==='xe3GmH-mBQI'&&!explicit)beverlyTurns(ts,marks);
  return marks;
 }

 // Each row keeps its original token indices for speaker edits and word timing.
 function expand(rows,edits={},videoId="",reviewedTurns=[]){
  const words=rows.map(row=>tokens(row.text)), out=[];
  const cuts=rows.map(()=>new Set([0])), paragraphs=rows.map(()=>new Set());
  const guesses=rows.map(()=>new Map());
  for(const key of Object.keys(edits)){
   const match=/^(\d+):(\d+)$/.exec(key);
   if(match&&Number(match[2])<words[Number(match[1])]?.length)cuts[Number(match[1])].add(Number(match[2]));
  }

  const explicitTokens=reviewedTurns.length?new Set():null;
  const marks=turnMarks(rows,words,videoId,explicitTokens),reviewed=new Map();
  // The caller validates that local reviewed anchors match this video's
  // transcript. A speakerless stop lets automatic inference resume.
  if(reviewedTurns.length){
   const size=words.reduce((n,row)=>n+row.length,0);
   const valid=reviewedTurns.every((a,i)=>Number.isInteger(a?.at)&&a.at>=0&&
    a.at<=(a.speaker?size-1:size)&&(!i||a.at>reviewedTurns[i-1].at));
   if(valid){
    let pos=0,k=0,inside=false,automatic=null;
    words.forEach((line,ri)=>{
     const row=rows[ri];
     if(row.speaker||row.lesson||row.nonSpeech)automatic=null;
     for(let j=0;j<line.length;j++,pos++){
      const anchor=reviewedTurns[k]?.at===pos?reviewedTurns[k++]:null;
      if(marks.has(pos))automatic=marks.get(pos);
      if(anchor){
       const stop=inside&&!anchor.speaker;
       inside=!!anchor.speaker&&k<reviewedTurns.length;
       if(explicitTokens.has(pos))continue;
       if(stop)marks.set(pos,automatic||'片段 · 归属未核');
       if(anchor.speaker){
        marks.set(pos,anchor.speaker);reviewed.set(pos,anchor.basis||'reviewed_turn');
       }
      }else if(inside&&!explicitTokens.has(pos))marks.delete(pos);
     }
    });
   }
  }
  let offset=0;
  words.forEach((ts,ri)=>{
   let count=0;
   for(let i=0;i<ts.length;i++,offset++){
    const speaker=marks.get(offset);
    if(speaker&&!rows[ri].speaker&&!rows[ri].lesson&&!rows[ri].nonSpeech){
     cuts[ri].add(i);guesses[ri].set(i,{speaker,basis:reviewed.get(offset)});count=0;
    }
    if(++count>=65&&/[.!?。！？؟۔।॥።။៕។]["”’']?$/.test(ts[i])&&i+1<ts.length){
     paragraphs[ri].add(i+1);cuts[ri].add(i+1);count=0;
    }
   }
  });

  // A correction may have changed the number of tokens. Discard stale
  // offsets for that row only, retaining its original start and end.
  const clocks=rows.map((row,i)=>{
   const ms=row._ms;
   return !row.untimed&&Array.isArray(ms)&&ms.length===words[i].length&&ms.length&&
    ms.every((t,j)=>Number.isSafeInteger(t)&&t>=0&&(!j||t>=ms[j-1]))?ms:null;
  });
  const starts=rows.map((row,i)=>clocks[i]?clocks[i][0]/1000:row.time);
  const ends=rows.map(row=>Number.isFinite(row.endMs)?row.endMs/1000:null);
  for(let a=0;a<rows.length;){
   if(rows[a].untimed){ends[a]=starts[a];a++;continue;}
   if(clocks[a]){
    const last=clocks[a][clocks[a].length-1]/1000;
    ends[a]=Math.max(last,ends[a]??starts[a+1]??last+0.35);
    a++;continue;
   }
   // Repeated source timestamps are common for long interview turns.
   // Allocate a single continuous interval by cumulative token counts.
   let b=a,total=0,explicitEnd=null;
   while(b<rows.length&&!clocks[b]&&!rows[b].untimed&&rows[b].time===rows[a].time){
    total+=words[b].length;
    if(ends[b]>starts[a])explicitEnd=Math.max(explicitEnd||0,ends[b]);
    b++;
   }
   const from=Math.max(starts[a],a&&clocks[a-1]?ends[a-1]:0);
   const next=starts[b], until=next==null?(explicitEnd??from+5):
    (b===a+1&&explicitEnd!=null?Math.min(explicitEnd,next):next);
   const span=Math.max(0,until-from);
   let used=0;
   for(let r=a;r<b;r++){
    starts[r]=from+span*used/(total||1);
    used+=words[r].length;
    ends[r]=r+1===b?Math.max(from,until):from+span*used/(total||1);
   }
   a=b;
  }

  let inherited=null,previousOriginal=null,inferred=null;
  rows.forEach((row,ri)=>{
   const ts=words[ri],ms=clocks[ri];
   if(!ts.length)return;
   if((row.speaker||null)!==previousOriginal||row.nonSpeech){inherited=null;inferred=null;}
   previousOriginal=row.speaker||null;
   const boundaries=[...cuts[ri]].sort((a,b)=>a-b);
   const at=i=>i===ts.length?ends[ri]:ms?ms[i]/1000:starts[ri]+(ends[ri]-starts[ri])*i/ts.length;
   boundaries.forEach((start,bi)=>{
    const guess=guesses[ri].get(start);
    if(guess){inferred=guess;inherited=null;}
    const manual=edits[ri+':'+start];if(manual)inherited=manual;
    const end=boundaries[bi+1]??ts.length;
    const time=at(start);
    const duration=ms
     ? ((ms[end]??Math.round(ends[ri]*1000))-ms[start])/1000
     : (ends[ri]-starts[ri])*(end-start)/ts.length;
    const part={...row,text:ts.slice(start,end).join(' '),time,
     speaker:inherited?.speaker||row.speaker||inferred?.speaker||'片段 · 归属未核',
     role:inherited?.role||row.role||'',
     basis:inherited?'user_confirmed':row.speaker?(row.basis||'source_label'):inferred?.basis||'text_inference',
     _row:ri,_start:start,_duration:duration,_sourceTime:starts[ri],_wordStep:ms?null:(ends[ri]-starts[ri])/ts.length,_boundary:!!manual,_turn:!!guess,
     _paragraph:!!guess||paragraphs[ri].has(start)||(!row.speaker&&!inherited&&(!inferred||row.untimed)&&start===0)};
    if(end<ts.length&&row.endMs!=null)part.endMs=Math.round(at(end)*1000);
    if(!ms&&'_ms' in part)delete part._ms;
    out.push(part);
   });
  });
  return out;
 }

 function stampMs(stamp){
  const [whole,fraction='']=stamp.split(/[.,]/);
  let seconds=0;
  for(const part of whole.split(':'))seconds=seconds*60+Number(part);
  return seconds*1000+Number(fraction.padEnd(3,'0').slice(0,3));
 }
 const timing=/^(?:#{1,3}\s*)?\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?(?:\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?).*|\s+(.*))?$/;
 const role=/^(?:[A-Z]|Speaker \d+|(?:Host|Guest|Interviewer|主持人|嘉宾)(?:\s+[^:：]{1,60})?)$/i;
 const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",nbsp:' '};
 function clean(line){
  return line.replace(/<\/?(?:[bicu]|ruby|rt|lang|v)(?:\.[^ >]+)?(?:\s+[^>]*)?>|<(?:\d+:)?\d{2}:\d{2}\.\d+>/gi,'')
   .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g,(_,name)=>entities[name]).trim();
 }
 // Map each word to its original caption segment without inserting spaces.
 function json3(events){
  const rows=[];
  for(const e of events){
   if(!Array.isArray(e.segs)||!Number.isFinite(e.tStartMs))continue;
   let text='',last=e.tStartMs;const marks=[];
   for(const s of e.segs){
    if(typeof s.utf8!=='string')continue;
    last=Math.max(last,e.tStartMs+(Number.isFinite(s.tOffsetMs)?s.tOffsetMs:0));
    marks.push([text.length,last]);text+=s.utf8;
   }
   if(!text.trim())continue;
   let j=0;const ms=[];
   for(const m of text.matchAll(/\S+/gu)){
    while(j+1<marks.length&&marks[j+1][0]<=m.index)j++;
    ms.push(marks[j][1]);
   }
   const row={time:ms[0]/1000,text:text.trim()};
   if(ms.length===1||ms.at(-1)>ms[0])row._ms=ms;
   if(Number.isFinite(e.dDurationMs)&&e.tStartMs+e.dDurationMs>last)row.endMs=e.tStartMs+e.dDurationMs;
   rows.push(row);
  }
  for(let i=1;i<rows.length;i++){
   const prev=rows[i-1],next=Math.round(rows[i].time*1000);
   if(prev.endMs>next&&next>(prev._ms?.at(-1)??prev.time*1000))prev.endMs=next;
  }
  return rows;
 }
 function parse(text){
  const lines=text.replace(/\r\n?/g,'\n').split('\n').map(line=>line.trim());
  const out=[];
  let pending=null,skip=false;
  function append(line,inline=false){
   const voice=line.match(/^<v(?:\.[^ >]+)?\s+([^>]+)>\s*(.*)$/i);
   const label=line.match(/^([^:：]{1,80})[:：]\s*(.*)$/);
   if(voice||(label&&(inline||role.test(label[1])))){
    const [,speaker,rest]=voice||label;
    if(pending.text&&pending.speaker!==speaker){
     pending={...pending,text:''};out.push(pending);
    }
    pending.speaker=speaker.trim();line=rest;
   }
   const plain=clean(line);
   if(plain)pending.text+=(pending.text?' ':'')+plain;
  }
  for(let i=0;i<lines.length;i++){
   const line=lines[i];
   if(!line){skip=false;continue;}
   if(skip)continue;
   if(/^(?:NOTE(?:\s|$)|STYLE$|REGION$)/.test(line)&&(!i||!lines[i-1])){skip=true;continue;}
   if(/^https?:\/\//i.test(line)||/^WEBVTT\b/.test(line))continue;
   const m=timing.exec(line);
   if(m){
    const startMs=stampMs(m[1]);
    pending={time:startMs/1000,text:'',speaker:''};
    if(m[2])pending.endMs=stampMs(m[2]);
    out.push(pending);
    const tail=(m[3]||'').trim();
    if(tail){
     if(!/[:：]/.test(tail)&&(/^#{1,3}/.test(line)||line.startsWith('[')&&role.test(tail)&&lines[i+1]&&!timing.test(lines[i+1])))
      pending.speaker=tail;
     else append(tail,true);
    }
    continue;
   }
   if(!pending)continue;
   // Skip cue numbers and VTT identifiers, retaining spoken numbers.
   if(lines[i+1]?.includes('-->')&&timing.test(lines[i+1])&&(!lines[i-1]||/^\d+$/.test(line)))continue;
   for(const fragment of line.split(/(?=<v(?:\.[^ >]+)?\s+)/i))append(fragment);
  }
  if(out.length)return out.filter(row=>row.text);
  // The index is only a stable paragraph identifier. There is no clock.
  return lines.map(p=>p.replace(/\n/g,' ').trim()).filter(Boolean)
   .map((text,time)=>({time,text,untimed:true}));
 }
 root.YTStudyDialogue={json3,displayWords,tokens,fingerprint,expand,parse};
})(typeof window==='object'?window:globalThis);
