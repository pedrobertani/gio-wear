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
 if(path==='/api/catalog' && method==='GET'){
 const current=await read('catalog');return json(current?JSON.parse(current):{revision:'',catalog:JSON.parse(await read('shop')||'null')})}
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
 if(path==='/api/media'&&method==='POST'){
 const type=request.headers.get('content-type');const ext=Object.entries(mediaTypes).find(([,v])=>v===type)?.[0];if(!ext)return json({},415);
 const limit=20*1024*1024;const size=Number(request.headers.get('content-length'));if(size>limit)return json({},413);
 const reader=request.body?.getReader();if(!reader)return json({},400);const chunks=[];let bytes=0;
 for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>limit){await reader.cancel();return json({},413)}chunks.push(value)}
 if(!bytes)return json({},400);const id=crypto.randomUUID()+'.'+ext;await env.MEDIA.put(id,await new Blob(chunks).arrayBuffer());return json({url:'/media/'+id},201)}
 if(path==='/api/session'&&method==='GET')return json({ok:true});
 if(path==='/api/logout'&&method==='POST'){await db.prepare('DELETE FROM gio_store WHERE id=?').bind(session).run();return json({},200,{'Set-Cookie':'gio=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0'})}
 if(path==='/api/catalog'&&method==='PUT'){
 const {catalog:c,revision}=await request.json();if(typeof revision!=='string'||!validCatalog(c))return json({},400);
 const next=crypto.randomUUID();const value=JSON.stringify({revision:next,catalog:c});
 const result=await db.prepare("INSERT INTO gio_store(id,value,expires) SELECT 'catalog',?,0 WHERE ?='' OR EXISTS(SELECT 1 FROM gio_store WHERE id='catalog') ON CONFLICT(id) DO UPDATE SET value=excluded.value WHERE json_extract(gio_store.value,'$.revision')=?").bind(value,revision,revision).run();
 return result.meta.changes?json({revision:next}):json({},409)}
 if(path==='/api/shop'&&method==='PUT'){
 const data=await request.json();
 if(!data||!['titles','names','cats','photos'].every(k=>Array.isArray(data[k])&&data[k].length===3&&data[k].every(v=>typeof v==='string'&&v.trim()&&v.length<=2048))||!data.photos.every(v=>/^https:\/\//i.test(v)||['vestido.jpg','flora.jpg','essencial.jpg'].includes(v))||!/^#[a-f0-9]{6}$/i.test(data.tone)||typeof data.phone!=='string'||!/^([0-9]{10,15})?$/.test(data.phone))return json({},400);
 await save('shop',JSON.stringify(Object.fromEntries(['titles','names','cats','photos','phone','tone'].map(k=>[k,data[k]]))),0);return json({ok:true})}
 return json({},404)}
export default {async fetch(request,env){const p=new URL(request.url).pathname;if(p.startsWith('/media/'))return serveMedia(request,env,p.slice(7));if(p.startsWith('/api/')){try{return await api(request,env,p)}catch{return json({},500)}}if(p==='/'||p==='/index.html')return new Response(HTML,{headers:{'Content-Type':'text/html;charset=utf-8'}});const img=IMAGES[p.slice(1)];if(typeof img==='string')return new Response(Uint8Array.from(atob(img),c=>c.charCodeAt(0)),{headers:{'Content-Type':'image/jpeg'}});return new Response('',{status:404})}};

function validCatalog(c){
 const text=(v,max=200)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
 const photo=v=>text(v,2048)&&(['vestido.jpg','flora.jpg','essencial.jpg'].includes(v)||/^https:\/\//i.test(v));
 const list=(v,max)=>Array.isArray(v)&&v.length<=max&&v.every(x=>x&&typeof x.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(x.id))&&new Set(v.map(x=>x.id)).size===v.length;
 if(!c||c.version!==2||!/^#[a-f0-9]{6}$/i.test(c.tone)||typeof c.phone!=='string'||!/^([0-9]{10,15})?$/.test(c.phone)||!list(c.categories,500)||!list(c.banners,100)||!list(c.products,3000))return false;
 const cats=new Set(c.categories.map(x=>x.id));
 return c.categories.every(x=>text(x.name))&&c.banners.every(b=>text(b.title)&&(!b.kind||['video','image'].includes(b.kind))&&(photo(b.photo)||mediaName.test(String(b.photo).slice(7))&&b.photo.startsWith('/media/'))&&(b.category===''||cats.has(b.category)))&&c.products.every(p=>text(p.name)&&cats.has(p.category)&&Number.isFinite(p.price)&&p.price>=0&&typeof p.description==='string'&&p.description.length<=8000&&Array.isArray(p.photos)&&p.photos.length>0&&p.photos.length<=30&&p.photos.every(photo)&&Array.isArray(p.variants)&&p.variants.length>0&&p.variants.length<=500&&p.variants.every(v=>v&&text(v.color)&&text(v.size)&&typeof v.available==='boolean'))&&JSON.stringify(c).length<1500000
}

const mediaTypes={mp4:'video/mp4',webm:'video/webm',jpg:'image/jpeg',png:'image/png',webp:'image/webp'};
const mediaName=/^[a-f0-9-]{36}\.(mp4|webm|jpg|png|webp)$/;
async function serveMedia(request,env,id){
 if(!['GET','HEAD'].includes(request.method)||!mediaName.test(id))return new Response('',{status:404});
 const data=await env.MEDIA.get(id,'arrayBuffer');if(!data)return new Response('',{status:404});
 const length=data.byteLength,headers={'Content-Type':mediaTypes[id.split('.').pop()],'Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'};
 const range=request.headers.get('Range');let start=0,end=length-1;
 if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||!(m[1]||m[2]))return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+length}});
 start=m[1]?Number(m[1]):Math.max(0,length-Number(m[2]));end=m[1]&&m[2]?Math.min(end,Number(m[2])):end;
 if(start>end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+length}});headers['Content-Range']='bytes '+start+'-'+end+'/'+length}
 headers['Content-Length']=String(end-start+1);return new Response(request.method==='HEAD'?null:range?data.slice(start,end+1):data,{status:range?206:200,headers})
}
