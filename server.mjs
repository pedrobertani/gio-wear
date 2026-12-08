const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store',...extra}});
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const enc=new TextEncoder();
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
async function api(request,env,path){
 const db=env.DB;
 await db.prepare('CREATE TABLE IF NOT EXISTS gio_store (id TEXT PRIMARY KEY,value TEXT,expires INTEGER DEFAULT 0)').run();
 const read=id=>db.prepare('SELECT value FROM gio_store WHERE id=? AND (expires=0 OR expires>unixepoch())').bind(id).first('value');
 const save=(id,value,seconds)=>db.prepare('INSERT OR REPLACE INTO gio_store(id,value,expires) VALUES(?,?,CASE WHEN ?=0 THEN 0 ELSE unixepoch()+? END)').bind(id,value,seconds,seconds).run();
 const method=request.method;
 if(method!=='GET' && request.headers.get('Origin')!==new URL(request.url).origin)return json({},403);
 if(path==='/api/shop' && method==='GET')return json(JSON.parse(await read('shop')||'null'));
 const raw=(request.headers.get('Cookie')||'').match(/(?:^|; )gio=([a-f0-9]{64})(?:;|$)/)?.[1];
 const session=raw?'s:'+await digest(raw):'';
 if(path==='/api/login' && method==='POST'){
 const ip='a:'+await digest(request.headers.get('CF-Connecting-IP')||'local');
 if(Number(await read(ip))>=10)return json({},429);
 const {user,password}=await request.json();
 if(typeof password!=='string'||password.length>256)return json({},400);
 const [salt,hash]=env.OWNER_VERIFIER.split('.');
 const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
 const actual=hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256));
 if(user!=='mimartins'||actual!==hash){
 await db.prepare("INSERT INTO gio_store VALUES(?,1,unixepoch()+600) ON CONFLICT(id) DO UPDATE SET value=CASE WHEN expires<=unixepoch() THEN 1 ELSE CAST(value AS INTEGER)+1 END, expires=CASE WHEN expires<=unixepoch() THEN unixepoch()+600 ELSE expires END").bind(ip).run();return json({},401)}
 const token=hex(crypto.getRandomValues(new Uint8Array(32)));await save('s:'+await digest(token),'1',28800);
 await db.prepare('DELETE FROM gio_store WHERE id=? OR (expires>0 AND expires<=unixepoch())').bind(ip).run();
 return json({},200,{'Set-Cookie':'gio='+token+'; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'})}
 if(!session||!await read(session))return json({},401);
 if(path==='/api/session'&&method==='GET')return json({ok:true});
 if(path==='/api/logout'&&method==='POST'){await db.prepare('DELETE FROM gio_store WHERE id=?').bind(session).run();return json({},200,{'Set-Cookie':'gio=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0'})}
 if(path==='/api/shop'&&method==='PUT'){
 const data=await request.json();
 if(!data||!['titles','names','cats','photos'].every(k=>Array.isArray(data[k])&&data[k].length===3&&data[k].every(v=>typeof v==='string'&&v.trim()&&v.length<=2048))||!data.photos.every(v=>/^https:\/\//i.test(v)||['vestido.jpg','flora.jpg','essencial.jpg'].includes(v))||!/^#[a-f0-9]{6}$/i.test(data.tone)||typeof data.phone!=='string'||!/^([0-9]{10,15})?$/.test(data.phone))return json({},400);
 await save('shop',JSON.stringify(Object.fromEntries(['titles','names','cats','photos','phone','tone'].map(k=>[k,data[k]]))),0);return json({ok:true})}
 return json({},404)}
export default {async fetch(request,env){const p=new URL(request.url).pathname;if(p.startsWith('/api/')){try{return await api(request,env,p)}catch{return json({},500)}}if(p==='/'||p==='/index.html')return new Response(HTML,{headers:{'Content-Type':'text/html;charset=utf-8'}});const img=IMAGES[p.slice(1)];if(typeof img==='string')return new Response(Uint8Array.from(atob(img),c=>c.charCodeAt(0)),{headers:{'Content-Type':'image/jpeg'}});return new Response('',{status:404})}};
