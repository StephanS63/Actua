import { useState, useEffect, useRef } from "react";
import * as XLSX from "xlsx";

const KEY = "actualiteitscheck_v4";
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)||"null"); } catch { return null; } };
const save = d => localStorage.setItem(KEY, JSON.stringify(d));
const uid  = () => Math.random().toString(36).slice(2,10);

const initData = () => ({
  users: [{ id:"t1", role:"teacher", name:"Leerkracht", email:"leerkracht@school.be", password:"school123" }],
  articles: [], sessions: [], assignments: [],
  settings: { maxArticles: 10 }
});

// ── Browser fingerprint ───────────────────────────────────────────────────────
const getFingerprint = () => {
  const nav = window.navigator;
  const scr = window.screen;
  const parts = [
    nav.userAgent, nav.language, nav.platform,
    `${scr.width}x${scr.height}x${scr.colorDepth}`,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    nav.hardwareConcurrency||"?",
    nav.deviceMemory||"?",
  ];
  // simple hash
  const str = parts.join("|");
  let h = 0;
  for(let i=0;i<str.length;i++) h = Math.imul(31,h)+str.charCodeAt(i)|0;
  return (h>>>0).toString(16).toUpperCase().padStart(8,"0");
};

// ── Claude helpers ────────────────────────────────────────────────────────────
const claude = async (system, userMsg, extra={}) => {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body: JSON.stringify({ model:"claude-sonnet-4-20250514", max_tokens:2000, system, messages:[{role:"user",content:userMsg}], ...extra })
  });
  return r.json();
};
const parseJSON = txt => {
  const c = txt.replace(/```json|```/g,"").trim();
  const s=c.indexOf("["),e=c.lastIndexOf("]");
  if(s===-1||e===-1) return null;
  try { return JSON.parse(c.slice(s,e+1)); } catch { return null; }
};
const DIFFICULTY = { easy:"makkelijk (basiskennis, letterlijk uit de tekst)", medium:"gemiddeld (begrip en verband leggen)", hard:"moeilijk (analyse, kritisch denken, eigen mening onderbouwen)" };

async function generateQuestions(articles, num, types, difficulty) {
  const txt = articles.map((a,i)=>`Artikel ${i+1}: ${a.title}\n${a.summary}`).join("\n\n");
  const typeDesc = types==="both"?"een mix van meerkeuze- en open vragen":types==="mc"?"alleen meerkeuzevragen (4 opties, 1 correct)":"alleen open vragen";
  const d = await claude(
    "Je genereert educatieve toetsvragen. Geef ALLEEN een JSON-array terug, geen uitleg.",
    `Genereer ${num} ${typeDesc} op niveau ${DIFFICULTY[difficulty]||DIFFICULTY.medium} in het Nederlands voor leerlingen 16-18 jaar (Vlaams secundair) op basis van:\n\n${txt}\n\nFormaat:\n[{"id":"q1","type":"mc","question":"...","options":["A) ...","B) ...","C) ...","D) ..."],"correct":"A) ...","points":1}]\nVoor open vragen: type="open", geen options/correct. Enkel JSON.`
  );
  return parseJSON(d.content?.map(b=>b.text||"").join("")||"") || [];
}
async function gradeAnswers(questions, answers) {
  const pairs = questions.map(q=>({question:q.question,type:q.type,correct:q.correct||null,answer:answers[q.id]||"(geen antwoord)"}));
  const d = await claude(
    "Je bent een correctieve leerkracht. Geef ALLEEN een JSON-array terug.",
    `Verbeter deze antwoorden en geef feedback in het Nederlands:\n${JSON.stringify(pairs)}\n\nFormaat:\n[{"questionIndex":0,"score":0.5,"maxScore":1,"feedback":"..."}]\nscore=getal 0-1. Enkel JSON.`
  );
  return parseJSON(d.content?.map(b=>b.text||"").join("")||"") || [];
}

// ── Styles ────────────────────────────────────────────────────────────────────
const S = {
  inp: {display:"block",width:"100%",border:"1px solid #d1d5db",borderRadius:8,padding:"9px 12px",fontSize:14,marginBottom:12,boxSizing:"border-box",outline:"none",background:"#fff"},
  btn: (bg,w="100%") => ({background:bg,color:"#fff",border:"none",borderRadius:8,padding:"10px 18px",fontSize:14,fontWeight:600,cursor:"pointer",width:w}),
  card: {background:"#fff",borderRadius:12,padding:20,boxShadow:"0 2px 8px #0001",marginBottom:12},
  tag: (bg,col) => ({background:bg,color:col,borderRadius:6,padding:"2px 8px",fontSize:12,fontWeight:600}),
};

// ── App ───────────────────────────────────────────────────────────────────────
export default function App() {
  const [db,setDb]=useState(()=>load()||initData());
  const [user,setUser]=useState(null);
  const [view,setView]=useState("login");
  const [examAssignment,setExamAssignment]=useState(null);

  useEffect(()=>{
    const cutoff=Date.now()-7*24*60*60*1000;
    setDb(prev=>{
      const filtered=prev.articles.filter(a=>new Date(a.addedAt).getTime()>cutoff);
      if(filtered.length!==prev.articles.length){const next={...prev,articles:filtered};save(next);return next;}
      return prev;
    });
  },[]);

  const upDb=fn=>setDb(prev=>{const next=fn(prev);save(next);return next;});
  const login=(cred,pw)=>{
    const u=db.users.find(u=>(u.email===cred||u.name===cred)&&u.password===pw);
    if(!u) return false;
    setUser(u);setView(u.role==="teacher"?"t-home":"s-home");return true;
  };
  const logout=()=>{setUser(null);setView("login");setExamAssignment(null);};

  if(view==="login") return <Login onLogin={login}/>;
  if(view==="exam"&&examAssignment)
    return <ExamScreen assignment={examAssignment} user={user} db={db}
      onFraud={(id,e)=>upDb(d=>({...d,assignments:d.assignments.map(a=>a.id===id?{...a,fraudLog:[...(a.fraudLog||[]),e]}:a)}))}
      onSubmit={updated=>{upDb(d=>({...d,assignments:d.assignments.map(a=>a.id===updated.id?updated:a)}));setExamAssignment(null);setView("s-home");}}/>;
  if(user?.role==="teacher")
    return <TeacherApp view={view} setView={setView} user={user} db={db} upDb={upDb} onLogout={logout}/>;
  return <StudentApp view={view} setView={setView} user={user} db={db} upDb={upDb} onLogout={logout}
    onStartExam={a=>{setExamAssignment(a);setView("exam");}}/>;
}

// ── Login ─────────────────────────────────────────────────────────────────────
function Login({onLogin}){
  const [cred,setCred]=useState("");const [pw,setPw]=useState("");const [err,setErr]=useState("");
  const go=()=>{if(!onLogin(cred,pw))setErr("Ongeldige naam/e-mail of wachtwoord.");};
  return(
    <div style={{minHeight:"100vh",background:"linear-gradient(135deg,#1a237e,#283593)",display:"flex",alignItems:"center",justifyContent:"center"}}>
      <div style={{background:"#fff",borderRadius:20,padding:44,width:360,boxShadow:"0 12px 40px #0005"}}>
        <div style={{textAlign:"center",marginBottom:28}}>
          <div style={{fontSize:44}}>📰</div>
          <h2 style={{margin:"10px 0 4px",color:"#1a237e",fontSize:22}}>Actualiteitscheck</h2>
          <p style={{color:"#6b7280",fontSize:13,margin:0}}>3de graad secundair onderwijs</p>
        </div>
        <label style={{fontSize:13,color:"#374151",fontWeight:600}}>Naam of e-mailadres</label>
        <input style={S.inp} value={cred} onChange={e=>setCred(e.target.value)} placeholder="Jouw naam of e-mail"/>
        <label style={{fontSize:13,color:"#374151",fontWeight:600}}>Wachtwoord</label>
        <input style={S.inp} type="password" value={pw} onChange={e=>setPw(e.target.value)} onKeyDown={e=>e.key==="Enter"&&go()} placeholder="••••••••"/>
        {err&&<p style={{color:"#dc2626",fontSize:13,marginBottom:8}}>{err}</p>}
        <button style={S.btn("#1a237e")} onClick={go}>Aanmelden</button>
        <div style={{marginTop:18,padding:12,background:"#f3f4f6",borderRadius:8,fontSize:12,color:"#6b7280"}}>
          <p style={{margin:"0 0 2px",fontWeight:600}}>Demo leerkracht:</p>
          <p style={{margin:"0 0 8px"}}>leerkracht@school.be / school123</p>
          <p style={{margin:"0 0 2px",fontWeight:600}}>Leerlingen:</p>
          <p style={{margin:0}}>Naam + wachtwoord (aangemaakt door leerkracht)</p>
        </div>
      </div>
    </div>
  );
}

// ── Nav ───────────────────────────────────────────────────────────────────────
function Nav({user,view,setView,tabs,onLogout}){
  return(
    <nav style={{background:"#1a237e",color:"#fff",padding:"0 20px",display:"flex",alignItems:"center",gap:4,minHeight:56,flexWrap:"wrap"}}>
      <span style={{fontSize:20,marginRight:6}}>📰</span>
      <span style={{fontWeight:700,fontSize:15,marginRight:12,whiteSpace:"nowrap"}}>Actualiteitscheck 3de graad</span>
      <div style={{display:"flex",gap:2,flex:1,flexWrap:"wrap"}}>
        {tabs.map(([v,label,icon])=>(
          <button key={v} onClick={()=>setView(v)}
            style={{background:view===v?"rgba(255,255,255,0.2)":"transparent",border:"none",color:"#fff",cursor:"pointer",padding:"6px 12px",borderRadius:6,fontSize:13,fontWeight:view===v?700:400}}>
            {icon} {label}
          </button>
        ))}
      </div>
      <div style={{display:"flex",alignItems:"center",gap:10}}>
        <span style={{fontSize:13,opacity:.8,whiteSpace:"nowrap"}}>{user.role==="teacher"?"👩‍🏫":"🎓"} {user.name}</span>
        <button onClick={onLogout} style={{background:"rgba(255,255,255,0.15)",border:"1px solid rgba(255,255,255,0.35)",color:"#fff",cursor:"pointer",padding:"5px 14px",borderRadius:6,fontSize:13}}>Afmelden</button>
      </div>
    </nav>
  );
}

// ── TEACHER ───────────────────────────────────────────────────────────────────
function TeacherApp({view,setView,user,db,upDb,onLogout}){
  const tabs=[["t-home","Home","🏠"],["t-articles","Artikelen","📄"],["t-sessions","Toetsen","📝"],["t-users","Gebruikers","👥"],["t-results","Resultaten","📊"]];
  return(
    <div style={{minHeight:"100vh",background:"#f5f6fa"}}>
      <Nav user={user} view={view} setView={setView} tabs={tabs} onLogout={onLogout}/>
      <div style={{padding:28,maxWidth:1100,margin:"0 auto"}}>
        {view==="t-home"    &&<THome db={db} setView={setView}/>}
        {view==="t-articles"&&<TArticles db={db} upDb={upDb}/>}
        {view==="t-sessions"&&<TSessions db={db} upDb={upDb} user={user}/>}
        {view==="t-users"   &&<TUsers db={db} upDb={upDb} currentUser={user}/>}
        {view==="t-results" &&<TResults db={db}/>}
      </div>
    </div>
  );
}

function THome({db,setView}){
  const counts=[
    ["📄","Artikelen",db.articles.length,"t-articles"],
    ["📝","Toetsen",db.sessions.length,"t-sessions"],
    ["👥","Leerlingen",db.users.filter(u=>u.role==="student").length,"t-users"],
    ["✅","Ingediend",db.assignments.filter(a=>a.submitted).length,"t-results"],
  ];
  return(
    <div>
      <h2 style={{color:"#1a237e"}}>Dashboard</h2>
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:16}}>
        {counts.map(([ic,lb,val,v])=>(
          <div key={lb} onClick={()=>setView(v)} style={{...S.card,cursor:"pointer",textAlign:"center",marginBottom:0}}>
            <div style={{fontSize:32}}>{ic}</div>
            <div style={{fontSize:30,fontWeight:800,color:"#1a237e"}}>{val}</div>
            <div style={{color:"#6b7280",fontSize:14}}>{lb}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TArticles({db,upDb}){
  const [url,setUrl]=useState("https://www.vrtnws.be");
  const [maxArts,setMaxArts]=useState(db.settings?.maxArticles||10);
  const [loading,setLoading]=useState(false);
  const [msg,setMsg]=useState("");

  const saveMax=v=>{setMaxArts(v);upDb(d=>({...d,settings:{...d.settings,maxArticles:v}}));};
  const ageLabel=a=>{const days=Math.floor((Date.now()-new Date(a.addedAt).getTime())/(864e5));return days===0?"vandaag":days===1?"gisteren":`${days} dagen geleden`;};

  const fetch_=async()=>{
    setLoading(true);setMsg("Stap 1/2: Zoeken naar artikelen...");
    try{
      const sr=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({model:"claude-sonnet-4-20250514",max_tokens:2000,
          tools:[{type:"web_search_20250305",name:"web_search"}],tool_choice:{type:"any"},
          system:"Je bent een nieuwsassistent.",
          messages:[{role:"user",content:`Zoek recente nieuwsartikelen over politiek en economie van vrtnws.be van de laatste 7 dagen. Geef titels, URLs en samenvattingen van minstens ${maxArts} artikelen.`}]})});
      const sd=await sr.json();
      if(sd.error){setMsg(`❌ API fout: ${sd.error.message}`);setLoading(false);return;}
      const tb=sd.content?.filter(b=>b.type==="text").map(b=>b.text).join("\n")||"";
      if(!tb){setMsg("❌ Geen zoekresultaten.");setLoading(false);return;}
      setMsg("Stap 2/2: Verwerken...");
      const ed=await claude("Geef UITSLUITEND een JSON-array terug. Geen uitleg. Geen markdown.",
        `Zet om naar JSON-array van max ${maxArts} artikelen (politiek/economie):\n${tb}\n\nFormaat:\n[{"id":"1","title":"...","summary":"100 woorden NL","url":"https://...","date":"..."}]`);
      const arts=parseJSON(ed.content?.map(b=>b.text||"").join("")||"");
      if(!arts?.length){setMsg("❌ Geen artikelen gevonden.");setLoading(false);return;}
      upDb(d=>({...d,articles:[...d.articles.filter(a=>a.source!==url),...arts.map(a=>({...a,id:uid(),source:url,addedAt:new Date().toISOString()}))]}));
      setMsg(`✅ ${arts.length} artikelen opgehaald.`);
    }catch(e){setMsg(`❌ Fout: ${e.message}`);}
    setLoading(false);
  };

  return(
    <div>
      <h2 style={{color:"#1a237e"}}>Artikelen</h2>
      <div style={S.card}>
        <div style={{display:"grid",gridTemplateColumns:"1fr 120px",gap:12,alignItems:"end",marginBottom:12}}>
          <div><label style={{fontSize:13,fontWeight:600}}>URL (bron)</label><input style={{...S.inp,marginBottom:0}} value={url} onChange={e=>setUrl(e.target.value)}/></div>
          <div><label style={{fontSize:13,fontWeight:600}}>Max. artikelen</label><input style={{...S.inp,marginBottom:0}} type="number" min={1} max={30} value={maxArts} onChange={e=>saveMax(+e.target.value)}/></div>
        </div>
        <button style={S.btn("#1a237e","auto")} onClick={fetch_} disabled={loading}>{loading?"⏳ Bezig...":"🔍 Artikelen ophalen"}</button>
        {msg&&<p style={{marginTop:10,fontSize:13,marginBottom:0,color:msg.startsWith("✅")?"#059669":"#dc2626"}}>{msg}</p>}
        <p style={{fontSize:12,color:"#9ca3af",margin:"8px 0 0"}}>⚠️ Artikelen worden automatisch verwijderd na 7 dagen.</p>
      </div>
      {db.articles.length===0&&<p style={{color:"#9ca3af"}}>Nog geen artikelen.</p>}
      {db.articles.map(a=>(
        <div key={a.id} style={S.card}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"start",gap:12}}>
            <div style={{flex:1}}>
              <p style={{fontWeight:700,margin:"0 0 4px",color:"#1a237e"}}>{a.title}</p>
              <p style={{fontSize:12,color:"#9ca3af",margin:"0 0 8px"}}>{ageLabel(a)} · {a.source}</p>
              <p style={{fontSize:13,color:"#4b5563",margin:0}}>{a.summary?.slice(0,200)}…</p>
            </div>
            <button onClick={()=>upDb(d=>({...d,articles:d.articles.filter(x=>x.id!==a.id)}))}
              style={{background:"#fee2e2",border:"none",borderRadius:6,padding:"4px 10px",cursor:"pointer",fontSize:12,color:"#dc2626",flexShrink:0}}>✕</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function TSessions({db,upDb,user}){
  const [open,setOpen]=useState(false);
  const [form,setForm]=useState({title:"",numQ:5,types:"both",difficulty:"medium",articleIds:[]});
  const [loading,setLoading]=useState(false);
  const [msg,setMsg]=useState("");
  const toggle=id=>setForm(f=>({...f,articleIds:f.articleIds.includes(id)?f.articleIds.filter(x=>x!==id):[...f.articleIds,id]}));
  const diffLabel=d=>({"easy":"🟢 Makkelijk","medium":"🟡 Gemiddeld","hard":"🔴 Moeilijk"})[d]||d;

  const create=async()=>{
    if(!form.title||!form.articleIds.length){setMsg("Vul een titel in en selecteer minstens 1 artikel.");return;}
    setLoading(true);setMsg("AI genereert vragen...");
    const arts=db.articles.filter(a=>form.articleIds.includes(a.id));
    const questions=await generateQuestions(arts,form.numQ,form.types,form.difficulty);
    if(!questions.length){setMsg("❌ Vragen genereren mislukt.");setLoading(false);return;}
    upDb(d=>({...d,sessions:[...d.sessions,{id:uid(),title:form.title,articleIds:form.articleIds,numQ:form.numQ,types:form.types,difficulty:form.difficulty,questions,createdBy:user.id,createdAt:new Date().toISOString()}]}));
    setMsg("✅ Toets aangemaakt!");setLoading(false);setOpen(false);setForm({title:"",numQ:5,types:"both",difficulty:"medium",articleIds:[]});
  };

  return(
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
        <h2 style={{color:"#1a237e",margin:0}}>Toetsen</h2>
        <button style={S.btn("#1a237e","auto")} onClick={()=>setOpen(!open)}>+ Nieuwe toets</button>
      </div>
      {open&&(
        <div style={{...S.card,border:"2px solid #c7d2fe",marginBottom:20}}>
          <h3 style={{marginTop:0}}>Nieuwe toets aanmaken</h3>
          <input style={S.inp} placeholder="Titel van de toets" value={form.title} onChange={e=>setForm(f=>({...f,title:e.target.value}))}/>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:12,marginBottom:12}}>
            <div><label style={{fontSize:13,fontWeight:600}}>Aantal vragen</label><input style={S.inp} type="number" min={1} max={20} value={form.numQ} onChange={e=>setForm(f=>({...f,numQ:+e.target.value}))}/></div>
            <div><label style={{fontSize:13,fontWeight:600}}>Type vragen</label>
              <select style={S.inp} value={form.types} onChange={e=>setForm(f=>({...f,types:e.target.value}))}>
                <option value="both">Mix (meerkeuze + open)</option>
                <option value="mc">Alleen meerkeuze</option>
                <option value="open">Alleen open</option>
              </select>
            </div>
            <div><label style={{fontSize:13,fontWeight:600}}>Moeilijkheidsgraad</label>
              <select style={S.inp} value={form.difficulty} onChange={e=>setForm(f=>({...f,difficulty:e.target.value}))}>
                <option value="easy">🟢 Makkelijk</option>
                <option value="medium">🟡 Gemiddeld</option>
                <option value="hard">🔴 Moeilijk</option>
              </select>
            </div>
          </div>
          <p style={{fontSize:13,fontWeight:600,marginBottom:8}}>Selecteer artikelen:</p>
          {db.articles.length===0&&<p style={{fontSize:13,color:"#9ca3af"}}>Geen artikelen beschikbaar.</p>}
          {db.articles.map(a=>(
            <label key={a.id} style={{display:"flex",alignItems:"center",gap:8,marginBottom:8,cursor:"pointer",fontSize:13}}>
              <input type="checkbox" checked={form.articleIds.includes(a.id)} onChange={()=>toggle(a.id)}/>{a.title}
            </label>
          ))}
          {msg&&<p style={{fontSize:13,marginBottom:8,color:msg.startsWith("✅")?"#059669":msg.startsWith("❌")?"#dc2626":"#6b7280"}}>{msg}</p>}
          <div style={{display:"flex",gap:8}}>
            <button style={S.btn("#1a237e","auto")} onClick={create} disabled={loading}>{loading?"⏳ Bezig...":"✅ Aanmaken"}</button>
            <button style={S.btn("#6b7280","auto")} onClick={()=>setOpen(false)}>Annuleren</button>
          </div>
        </div>
      )}
      {db.sessions.length===0&&<p style={{color:"#9ca3af"}}>Nog geen toetsen.</p>}
      {db.sessions.map(s=>{
        const done=db.assignments.filter(a=>a.sessionId===s.id&&a.submitted).length;
        return(
          <div key={s.id} style={{...S.card,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <div>
              <p style={{fontWeight:700,margin:"0 0 4px",color:"#1a237e"}}>{s.title}</p>
              <p style={{fontSize:12,color:"#9ca3af",margin:0}}>{s.numQ} vragen · {s.types==="both"?"Mix":s.types==="mc"?"Meerkeuze":"Open"} · {diffLabel(s.difficulty)} · {done} ingediend</p>
            </div>
            <button onClick={()=>upDb(d=>({...d,sessions:d.sessions.filter(x=>x.id!==s.id)}))}
              style={{background:"#fee2e2",border:"none",borderRadius:6,padding:"4px 10px",cursor:"pointer",fontSize:12,color:"#dc2626"}}>✕</button>
          </div>
        );
      })}
    </div>
  );
}

// ── TUsers with Excel import ──────────────────────────────────────────────────
function TUsers({db,upDb,currentUser}){
  const [tab,setTab]=useState("students");
  const [sForm,setSForm]=useState({name:"",klas:"",password:""});
  const [tForm,setTForm]=useState({name:"",email:"",password:""});
  const [msg,setMsg]=useState("");
  const fileRef=useRef();

  const students=db.users.filter(u=>u.role==="student");
  const teachers=db.users.filter(u=>u.role==="teacher");

  const addStudent=()=>{
    if(!sForm.name||!sForm.password){setMsg("❌ Vul naam en wachtwoord in.");return;}
    if(db.users.find(u=>u.name===sForm.name)){setMsg("❌ Naam al in gebruik.");return;}
    upDb(d=>({...d,users:[...d.users,{id:uid(),role:"student",name:sForm.name,klas:sForm.klas,password:sForm.password}]}));
    setSForm({name:"",klas:"",password:""});setMsg("✅ Leerling aangemaakt.");
  };

  const addTeacher=()=>{
    if(!tForm.name||!tForm.email||!tForm.password){setMsg("❌ Vul alle velden in.");return;}
    if(db.users.find(u=>u.email===tForm.email||u.name===tForm.name)){setMsg("❌ Naam of e-mail al in gebruik.");return;}
    upDb(d=>({...d,users:[...d.users,{id:uid(),role:"teacher",name:tForm.name,email:tForm.email,password:tForm.password}]}));
    setTForm({name:"",email:"",password:""});setMsg("✅ Leerkracht aangemaakt.");
  };

  const importExcel=e=>{
    const file=e.target.files[0]; if(!file) return;
    const reader=new FileReader();
    reader.onload=ev=>{
      try{
        const wb=XLSX.read(ev.target.result,{type:"binary"});
        const ws=wb.Sheets[wb.SheetNames[0]];
        const rows=XLSX.utils.sheet_to_json(ws,{defval:""});
        let added=0,skipped=0;
        const newUsers=[...db.users];
        rows.forEach(r=>{
          const name=(r["naam"]||r["Naam"]||r["name"]||"").toString().trim();
          const klas=(r["klas"]||r["Klas"]||r["class"]||"").toString().trim();
          const password=(r["wachtwoord"]||r["Wachtwoord"]||r["password"]||"leerling123").toString().trim();
          if(!name){skipped++;return;}
          if(newUsers.find(u=>u.name===name)){skipped++;return;}
          newUsers.push({id:uid(),role:"student",name,klas,password});
          added++;
        });
        upDb(d=>({...d,users:newUsers}));
        setMsg(`✅ ${added} leerlingen geïmporteerd, ${skipped} overgeslagen.`);
      }catch(err){setMsg(`❌ Fout bij importeren: ${err.message}`);}
    };
    reader.readAsBinaryString(file);
    e.target.value="";
  };

  const downloadTemplate=()=>{
    const ws=XLSX.utils.aoa_to_sheet([["naam","klas","wachtwoord"],["Jan Janssen","6A","welkom123"],["Lies Peeters","6B","welkom123"]]);
    const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,ws,"Leerlingen");
    XLSX.writeFile(wb,"leerlingen_template.xlsx");
  };

  return(
    <div>
      <h2 style={{color:"#1a237e"}}>Gebruikersbeheer</h2>
      <div style={{display:"flex",gap:8,marginBottom:20}}>
        {[["students",`👩‍🎓 Leerlingen (${students.length})`],["teachers",`👩‍🏫 Leerkrachten (${teachers.length})`]].map(([k,l])=>(
          <button key={k} onClick={()=>{setTab(k);setMsg("");}}
            style={{...S.btn(tab===k?"#1a237e":"#e5e7eb","auto"),color:tab===k?"#fff":"#374151"}}>
            {l}
          </button>
        ))}
      </div>

      {tab==="students"&&(
        <>
          <div style={{...S.card,border:"2px solid #c7d2fe"}}>
            <h3 style={{marginTop:0}}>Leerling toevoegen</h3>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr auto",gap:8,alignItems:"end"}}>
              <div><label style={{fontSize:13,fontWeight:600}}>Naam</label><input style={{...S.inp,marginBottom:0}} value={sForm.name} onChange={e=>setSForm(f=>({...f,name:e.target.value}))} placeholder="bv. Jan Janssen"/></div>
              <div><label style={{fontSize:13,fontWeight:600}}>Klas</label><input style={{...S.inp,marginBottom:0}} value={sForm.klas} onChange={e=>setSForm(f=>({...f,klas:e.target.value}))} placeholder="bv. 6A"/></div>
              <div><label style={{fontSize:13,fontWeight:600}}>Wachtwoord</label><input style={{...S.inp,marginBottom:0}} value={sForm.password} onChange={e=>setSForm(f=>({...f,password:e.target.value}))} placeholder="bv. welkom123"/></div>
              <button style={{...S.btn("#1a237e","auto"),marginTop:0}} onClick={addStudent}>+ Toevoegen</button>
            </div>
            {msg&&<p style={{fontSize:13,marginTop:8,marginBottom:0,color:msg.startsWith("✅")?"#059669":"#dc2626"}}>{msg}</p>}
          </div>

          <div style={{...S.card,border:"2px solid #bbf7d0"}}>
            <h3 style={{marginTop:0}}>📥 Importeren via Excel</h3>
            <p style={{fontSize:13,color:"#6b7280",marginTop:0}}>Kolommen: <strong>naam</strong>, <strong>klas</strong>, <strong>wachtwoord</strong>. Bestaande namen worden overgeslagen.</p>
            <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
              <button style={S.btn("#059669","auto")} onClick={()=>fileRef.current.click()}>📂 Excel importeren</button>
              <button style={S.btn("#6b7280","auto")} onClick={downloadTemplate}>⬇ Sjabloon downloaden</button>
            </div>
            <input ref={fileRef} type="file" accept=".xlsx,.xls" style={{display:"none"}} onChange={importExcel}/>
          </div>

          {students.length===0&&<p style={{color:"#9ca3af"}}>Nog geen leerlingen.</p>}
          {students.map(s=>(
            <div key={s.id} style={{...S.card,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div>
                <span style={{fontWeight:600}}>👤 {s.name}</span>
                {s.klas&&<span style={{...S.tag("#dbeafe","#1e40af"),marginLeft:8}}>{s.klas}</span>}
                <span style={{fontSize:12,color:"#9ca3af",marginLeft:10}}>Wachtwoord: {s.password}</span>
              </div>
              <button onClick={()=>upDb(d=>({...d,users:d.users.filter(u=>u.id!==s.id)}))}
                style={{background:"#fee2e2",border:"none",borderRadius:6,padding:"4px 10px",cursor:"pointer",fontSize:12,color:"#dc2626"}}>✕</button>
            </div>
          ))}
        </>
      )}

      {tab==="teachers"&&(
        <>
          <div style={{...S.card,border:"2px solid #c7d2fe"}}>
            <h3 style={{marginTop:0}}>Leerkracht toevoegen</h3>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr auto",gap:8,alignItems:"end"}}>
              <div><label style={{fontSize:13,fontWeight:600}}>Naam</label><input style={{...S.inp,marginBottom:0}} value={tForm.name} onChange={e=>setTForm(f=>({...f,name:e.target.value}))} placeholder="bv. Mevr. Pieters"/></div>
              <div><label style={{fontSize:13,fontWeight:600}}>E-mail</label><input style={{...S.inp,marginBottom:0}} value={tForm.email} onChange={e=>setTForm(f=>({...f,email:e.target.value}))} placeholder="bv. pieters@school.be"/></div>
              <div><label style={{fontSize:13,fontWeight:600}}>Wachtwoord</label><input style={{...S.inp,marginBottom:0}} value={tForm.password} onChange={e=>setTForm(f=>({...f,password:e.target.value}))} placeholder="••••••••"/></div>
              <button style={{...S.btn("#1a237e","auto"),marginTop:0}} onClick={addTeacher}>+ Toevoegen</button>
            </div>
            {msg&&<p style={{fontSize:13,marginTop:8,marginBottom:0,color:msg.startsWith("✅")?"#059669":"#dc2626"}}>{msg}</p>}
          </div>
          {teachers.map(t=>(
            <div key={t.id} style={{...S.card,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div>
                <span style={{fontWeight:600}}>👩‍🏫 {t.name}</span>
                <span style={{fontSize:12,color:"#9ca3af",marginLeft:10}}>{t.email} · Wachtwoord: {t.password}</span>
                {t.id===currentUser.id&&<span style={{...S.tag("#dbeafe","#1e40af"),marginLeft:8}}>jij</span>}
              </div>
              {t.id!==currentUser.id&&(
                <button onClick={()=>upDb(d=>({...d,users:d.users.filter(u=>u.id!==t.id)}))}
                  style={{background:"#fee2e2",border:"none",borderRadius:6,padding:"4px 10px",cursor:"pointer",fontSize:12,color:"#dc2626"}}>✕</button>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

// ── TResults with Excel export ────────────────────────────────────────────────
function TResults({db}){
  const [sel,setSel]=useState(null);
  const [filterKlas,setFilterKlas]=useState("alle");
  const students=db.users.filter(u=>u.role==="student");
  const klassen=[...new Set(students.map(s=>s.klas).filter(Boolean))].sort();
  const diffLabel=d=>({"easy":"🟢 Makkelijk","medium":"🟡 Gemiddeld","hard":"🔴 Moeilijk"})[d]||"";

  const filtered=students.filter(s=>filterKlas==="alle"||(s.klas||"")=== filterKlas);

  const exportExcel=()=>{
    const rows=[];
    students.forEach(s=>{
      const mine=db.assignments.filter(a=>a.studentId===s.id&&a.submitted);
      if(mine.length===0){
        rows.push({Naam:s.name,Klas:s.klas||"",Toets:"",Datum:"",Score:"",Maximumscore:"",Percentage:"",Fraude:""});
      } else {
        mine.forEach(a=>{
          const session=db.sessions.find(x=>x.id===a.sessionId);
          const fraud=(a.fraudLog||[]).length;
          const maxScore=a.questions?.length||0;
          const score=+(a.total||0).toFixed(1);
          rows.push({
            Naam:s.name, Klas:s.klas||"",
            Toets:session?.title||"",
            Moeilijkheid:diffLabel(session?.difficulty||""),
            Datum:new Date(a.submittedAt).toLocaleDateString("nl-BE"),
            Score:score, Maximumscore:maxScore,
            Percentage:maxScore?Math.round(score/maxScore*100)+"%":"",
            "Fraude-events":fraud,
          });
        });
      }
    });
    const ws=XLSX.utils.json_to_sheet(rows);
    ws["!cols"]=[{wch:20},{wch:8},{wch:30},{wch:14},{wch:12},{wch:8},{wch:12},{wch:12},{wch:14}];
    const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,ws,"Resultaten");

    // Per klas tabblad
    klassen.forEach(klas=>{
      const klasRows=rows.filter(r=>r.Klas===klas);
      if(klasRows.length){
        const ws2=XLSX.utils.json_to_sheet(klasRows);
        XLSX.utils.book_append_sheet(wb,ws2,`Klas ${klas}`);
      }
    });

    XLSX.writeFile(wb,`resultaten_${new Date().toLocaleDateString("nl-BE").replace(/\//g,"-")}.xlsx`);
  };

  return(
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
        <h2 style={{color:"#1a237e",margin:0}}>Resultaten</h2>
        <button style={S.btn("#059669","auto")} onClick={exportExcel}>📊 Exporteren naar Excel</button>
      </div>
      <div style={{display:"flex",gap:8,marginBottom:16,flexWrap:"wrap",alignItems:"center"}}>
        <span style={{fontSize:13,fontWeight:600,color:"#374151"}}>Filter op klas:</span>
        {["alle",...klassen].map(k=>(
          <button key={k} onClick={()=>setFilterKlas(k)}
            style={{...S.btn(filterKlas===k?"#1a237e":"#e5e7eb","auto"),color:filterKlas===k?"#fff":"#374151",padding:"6px 14px",fontSize:13}}>
            {k==="alle"?"Alle klassen":k}
          </button>
        ))}
      </div>
      <div style={{display:"grid",gridTemplateColumns:sel?"260px 1fr":"1fr",gap:20}}>
        <div>
          {filtered.length===0&&<p style={{color:"#9ca3af"}}>Geen leerlingen gevonden.</p>}
          {filtered.map(s=>{
            const done=db.assignments.filter(a=>a.studentId===s.id&&a.submitted).length;
            const fraud=db.assignments.filter(a=>a.studentId===s.id).reduce((t,a)=>t+(a.fraudLog?.length||0),0);
            return(
              <div key={s.id} onClick={()=>setSel(s)} style={{...S.card,cursor:"pointer",border:sel?.id===s.id?"2px solid #1a237e":"2px solid transparent"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <div>
                    <span style={{fontWeight:700}}>👤 {s.name}</span>
                    {s.klas&&<span style={{...S.tag("#dbeafe","#1e40af"),marginLeft:8}}>{s.klas}</span>}
                  </div>
                </div>
                <p style={{fontSize:12,color:"#9ca3af",margin:"4px 0 0"}}>{done} ingediend {fraud>0&&<span style={{color:"#d97706"}}>· ⚠️ {fraud} fraude</span>}</p>
              </div>
            );
          })}
        </div>
        {sel&&(
          <div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
              <h3 style={{color:"#1a237e",margin:0}}>Resultaten – {sel.name} {sel.klas&&<span style={{...S.tag("#dbeafe","#1e40af"),marginLeft:6}}>{sel.klas}</span>}</h3>
              <button onClick={()=>setSel(null)} style={{background:"#f3f4f6",border:"none",borderRadius:6,padding:"4px 10px",cursor:"pointer",fontSize:13}}>✕ Sluiten</button>
            </div>
            {db.assignments.filter(a=>a.studentId===sel.id&&a.submitted).length===0&&<p style={{color:"#9ca3af"}}>Geen ingediende toetsen.</p>}
            {db.assignments.filter(a=>a.studentId===sel.id&&a.submitted).map(a=>{
              const session=db.sessions.find(s=>s.id===a.sessionId);
              return(
                <div key={a.id} style={S.card}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"start"}}>
                    <div>
                      <p style={{fontWeight:700,color:"#1a237e",margin:"0 0 2px"}}>{session?.title||"Toets"}</p>
                      <p style={{fontSize:12,color:"#9ca3af",margin:0}}>{new Date(a.submittedAt).toLocaleString("nl-BE")} {session&&<span style={{marginLeft:6}}>{diffLabel(session.difficulty)}</span>}</p>
                    </div>
                    <span style={{fontSize:20,fontWeight:800,color:"#059669"}}>{a.total?.toFixed(1)||0}/{a.questions?.length||0}</span>
                  </div>
                  {(a.fraudLog||[]).length>0&&(
                    <div style={{background:"#fef3c7",borderRadius:8,padding:10,marginTop:10}}>
                      <p style={{fontWeight:600,fontSize:13,margin:"0 0 4px",color:"#d97706"}}>⚠️ Fraudelog ({a.fraudLog.length})</p>
                      {a.fraudLog.map((f,i)=>(
                        <p key={i} style={{fontSize:12,margin:"2px 0",color:"#92400e"}}>
                          • {f.type} – {new Date(f.at).toLocaleTimeString("nl-BE")}
                          {f.fingerprint&&<span style={{marginLeft:8,fontFamily:"monospace",color:"#78350f"}}>🖥 {f.fingerprint}</span>}
                          {f.knownFingerprint&&f.fingerprint!==f.knownFingerprint&&<span style={{...S.tag("#fee2e2","#dc2626"),marginLeft:6}}>Ander toestel!</span>}
                        </p>
                      ))}
                    </div>
                  )}
                  {a.questions?.map((q,i)=>{
                    const fb=a.feedback?.[i];
                    return(
                      <div key={q.id} style={{borderTop:"1px solid #f0f0f0",paddingTop:10,marginTop:10}}>
                        <p style={{fontWeight:600,fontSize:14,margin:"0 0 4px"}}>{i+1}. {q.question}</p>
                        <p style={{fontSize:13,color:"#4b5563",margin:"0 0 4px"}}>Antwoord: <em>{a.answers?.[q.id]||"(geen)"}</em></p>
                        {fb&&<>
                          <p style={{fontSize:13,color:"#059669",margin:"0 0 4px"}}>Score: {fb.score}/{fb.maxScore}</p>
                          <p style={{fontSize:13,color:"#1e40af",background:"#eff6ff",borderRadius:6,padding:"6px 10px",margin:0}}>💬 {fb.feedback}</p>
                        </>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── STUDENT ───────────────────────────────────────────────────────────────────
function StudentApp({view,setView,user,db,upDb,onLogout,onStartExam}){
  const mine=db.assignments.filter(a=>a.studentId===user.id);
  const diffLabel=d=>({"easy":"🟢 Makkelijk","medium":"🟡 Gemiddeld","hard":"🔴 Moeilijk"})[d]||"";

  const start=session=>{
    let a=mine.find(x=>x.sessionId===session.id&&!x.submitted);
    if(!a){
      a={id:uid(),sessionId:session.id,studentId:user.id,questions:session.questions,answers:{},feedback:null,total:null,submitted:false,startedAt:new Date().toISOString(),submittedAt:null,fraudLog:[],knownFingerprint:getFingerprint()};
      upDb(d=>({...d,assignments:[...d.assignments,a]}));
    }
    onStartExam(a);
  };

  const tabs=[["s-home","Toetsen","📋"],["s-results","Mijn resultaten","📊"]];
  return(
    <div style={{minHeight:"100vh",background:"#f5f6fa"}}>
      <Nav user={user} view={view} setView={setView} tabs={tabs} onLogout={onLogout}/>
      <div style={{padding:28,maxWidth:800,margin:"0 auto"}}>
        {view==="s-home"&&(
          <div>
            <h2 style={{color:"#1a237e"}}>Beschikbare toetsen</h2>
            {db.sessions.length===0&&<p style={{color:"#9ca3af"}}>Geen toetsen beschikbaar.</p>}
            {db.sessions.map(s=>{
              const done=mine.find(a=>a.sessionId===s.id&&a.submitted);
              return(
                <div key={s.id} style={{...S.card,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <div>
                    <p style={{fontWeight:700,margin:"0 0 4px",color:"#1a237e"}}>{s.title}</p>
                    <p style={{fontSize:13,color:"#9ca3af",margin:0}}>{s.numQ} vragen · {diffLabel(s.difficulty)}</p>
                  </div>
                  {done
                    ?<span style={{background:"#d1fae5",color:"#065f46",borderRadius:8,padding:"6px 14px",fontSize:13,fontWeight:600}}>✅ Afgelegd ({done.total?.toFixed(1)}/{done.questions?.length})</span>
                    :<button style={S.btn("#1a237e","auto")} onClick={()=>start(s)}>▶ Starten</button>}
                </div>
              );
            })}
          </div>
        )}
        {view==="s-results"&&(
          <div>
            <h2 style={{color:"#1a237e"}}>Mijn resultaten</h2>
            {mine.filter(a=>a.submitted).length===0&&<p style={{color:"#9ca3af"}}>Nog geen resultaten.</p>}
            {mine.filter(a=>a.submitted).map(a=>{
              const session=db.sessions.find(s=>s.id===a.sessionId);
              return(
                <div key={a.id} style={S.card}>
                  <div style={{display:"flex",justifyContent:"space-between"}}>
                    <p style={{fontWeight:700,color:"#1a237e",margin:"0 0 4px"}}>{session?.title||"Toets"}</p>
                    <span style={{fontSize:18,fontWeight:800,color:"#059669"}}>{a.total?.toFixed(1)||0}/{a.questions?.length||0}</span>
                  </div>
                  {session&&<p style={{fontSize:12,color:"#9ca3af",margin:"0 0 12px"}}>{diffLabel(session.difficulty)}</p>}
                  {a.questions?.map((q,i)=>{
                    const fb=a.feedback?.[i];
                    return(
                      <div key={q.id} style={{borderTop:"1px solid #f0f0f0",paddingTop:10,marginTop:10}}>
                        <p style={{fontWeight:600,fontSize:14,margin:"0 0 4px"}}>{i+1}. {q.question}</p>
                        <p style={{fontSize:13,color:"#4b5563",margin:"0 0 4px"}}>Jouw antwoord: <em>{a.answers?.[q.id]||"(geen)"}</em></p>
                        {fb&&<>
                          <p style={{fontSize:13,color:"#059669",margin:"0 0 4px"}}>Score: {fb.score}/{fb.maxScore}</p>
                          <p style={{fontSize:13,color:"#1e40af",background:"#eff6ff",borderRadius:6,padding:"6px 10px",margin:0}}>💬 {fb.feedback}</p>
                        </>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── EXAM ──────────────────────────────────────────────────────────────────────
function ExamScreen({assignment,user,onSubmit,onFraud}){
  const [answers,setAnswers]=useState(assignment.answers||{});
  const [fraudCount,setFraudCount]=useState(0);
  const [warning,setWarning]=useState("");
  const [submitting,setSubmitting]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const currentFP=getFingerprint();
  const knownFP=assignment.knownFingerprint;

  useEffect(()=>{
    // Warn immediately if different device
    if(knownFP&&currentFP!==knownFP){
      const entry={type:"Ander toestel gedetecteerd",at:new Date().toISOString(),fingerprint:currentFP,knownFingerprint:knownFP};
      onFraud(assignment.id,entry);
    }
    const el=document.documentElement;
    if(el.requestFullscreen) el.requestFullscreen().catch(()=>{});
    return()=>{if(document.exitFullscreen&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});};
  },[]);

  const logFraud=type=>{
    const entry={type,at:new Date().toISOString(),fingerprint:currentFP,knownFingerprint:knownFP};
    onFraud(assignment.id,entry);
    setFraudCount(c=>c+1);
    setWarning(`⚠️ ${type} gedetecteerd en geregistreerd!`);
    setTimeout(()=>setWarning(""),5000);
  };

  useEffect(()=>{
    const onVis=()=>{if(document.hidden)logFraud("Tabwissel");};
    const onBlur=()=>logFraud("Venster verlaten");
    const onFS=()=>{if(!document.fullscreenElement)logFraud("Fullscreen verlaten");};
    document.addEventListener("visibilitychange",onVis);
    window.addEventListener("blur",onBlur);
    document.addEventListener("fullscreenchange",onFS);
    return()=>{document.removeEventListener("visibilitychange",onVis);window.removeEventListener("blur",onBlur);document.removeEventListener("fullscreenchange",onFS);};
  },[assignment.id]);

  const submit=async()=>{
    setSubmitting(true);
    const grading=await gradeAnswers(assignment.questions,answers);
    const total=grading.reduce((s,g)=>s+(g.score||0),0);
    onSubmit({...assignment,answers,feedback:grading,total,submitted:true,submittedAt:new Date().toISOString()});
  };

  const deviceWarning=knownFP&&currentFP!==knownFP;

  return(
    <div style={{minHeight:"100vh",background:"#f5f6fa",userSelect:"none"}}
      onCopy={e=>e.preventDefault()} onContextMenu={e=>e.preventDefault()}>
      <div style={{background:"#1a237e",color:"#fff",padding:"12px 24px",display:"flex",alignItems:"center",gap:12}}>
        <span style={{fontSize:20}}>📰</span>
        <span style={{fontWeight:700}}>Actualiteitscheck 3de graad – Toets</span>
        <span style={{marginLeft:"auto",fontSize:13}}>🎓 {user.name}</span>
        {fraudCount>0&&<span style={{background:"#ef4444",borderRadius:8,padding:"4px 10px",fontSize:12}}>⚠️ {fraudCount} verdachte activiteit(en)</span>}
      </div>
      {deviceWarning&&<div style={{background:"#fee2e2",borderLeft:"4px solid #dc2626",padding:"10px 24px",color:"#991b1b",fontWeight:600,fontSize:14}}>
        ⚠️ Je gebruikt een ander toestel dan waarmee de toets gestart werd. Dit is geregistreerd.
      </div>}
      {warning&&<div style={{background:"#fef3c7",borderLeft:"4px solid #f59e0b",padding:"10px 24px",color:"#92400e",fontWeight:600}}>{warning}</div>}
      <div style={{maxWidth:760,margin:"0 auto",padding:28}}>
        {!confirmed?(
          <div style={{...S.card,textAlign:"center",padding:40}}>
            <div style={{fontSize:48,marginBottom:16}}>📋</div>
            <h2 style={{color:"#1a237e"}}>Klaar om te beginnen?</h2>
            {deviceWarning&&<div style={{background:"#fee2e2",borderRadius:8,padding:12,marginBottom:16,color:"#991b1b",fontWeight:600}}>⚠️ Toestelwaarschuwing: je gebruikt een ander apparaat dan bij de vorige sessie. Dit is geregistreerd.</div>}
            <p style={{color:"#4b5563",marginBottom:8}}>Je staat op het punt om de toets te starten.</p>
            <p style={{color:"#dc2626",fontWeight:600,marginBottom:28}}>⚠️ Tabwissels, fullscreen verlaten, kopiëren en toestelwissels worden geregistreerd.</p>
            <div style={{background:"#f3f4f6",borderRadius:8,padding:10,marginBottom:20,fontSize:12,color:"#6b7280",fontFamily:"monospace"}}>
              Toestel-ID: {currentFP}
            </div>
            <button style={{...S.btn("#1a237e","auto"),padding:"12px 32px",fontSize:16}} onClick={()=>setConfirmed(true)}>▶ Ik begrijp het – Start de toets</button>
          </div>
        ):(
          <>
            {assignment.questions.map((q,i)=>(
              <div key={q.id} style={S.card}>
                <p style={{fontWeight:700,fontSize:16,margin:"0 0 12px"}}>{i+1}. {q.question}</p>
                {q.type==="mc"
                  ?q.options.map(opt=>(
                    <label key={opt} style={{display:"flex",alignItems:"center",gap:10,marginBottom:8,cursor:"pointer",padding:"8px 12px",borderRadius:8,background:answers[q.id]===opt?"#eff6ff":"#f9fafb",border:answers[q.id]===opt?"1.5px solid #3b82f6":"1.5px solid transparent"}}>
                      <input type="radio" name={q.id} value={opt} checked={answers[q.id]===opt} onChange={()=>setAnswers(a=>({...a,[q.id]:opt}))}/>
                      <span style={{fontSize:14}}>{opt}</span>
                    </label>
                  ))
                  :<textarea style={{width:"100%",border:"1.5px solid #d1d5db",borderRadius:8,padding:10,fontSize:14,minHeight:90,resize:"vertical",boxSizing:"border-box"}}
                      placeholder="Typ hier je antwoord..."
                      value={answers[q.id]||""} onChange={e=>setAnswers(a=>({...a,[q.id]:e.target.value}))}/>
                }
              </div>
            ))}
            <button style={{...S.btn("#059669"),width:"100%",fontSize:16,padding:14}} onClick={submit} disabled={submitting}>
              {submitting?"⏳ Antwoorden worden verbeterd door AI...":"✅ Toets indienen"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
