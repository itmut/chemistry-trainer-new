import { DurableObject } from 'cloudflare:workers'
const allowed='https://itmut.github.io'
const bytes=new TextEncoder()
const fail=status=>new Response(null,{status})
const MiB=1024*1024
const chunk=6*MiB
const ok=(version,data=null)=>new Response(data,{headers:{'X-Version':version}})
export default {
 async fetch(req,env){
  if(req.headers.get('Origin')!==allowed)return fail(403)
  const headers={'Access-Control-Allow-Origin':allowed,'Access-Control-Allow-Methods':'GET, PUT, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Version','Access-Control-Expose-Headers':'X-Version','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'}
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
  const auth=req.headers.get('Authorization')||''
  const secret=env.POLKA_KEY
  const reply=(status,body=null)=>new Response(body,{status,headers})
  if(!/^[a-f0-9]{64}$/.test(secret||'')||!/^Bearer [a-f0-9]{64}$/.test(auth)||!crypto.subtle.timingSafeEqual(bytes.encode(auth.slice(7)),bytes.encode(secret)))return reply(401)
  if(!['GET','PUT'].includes(req.method))return reply(405)
  if(req.method==='PUT'&&Number(req.headers.get('Content-Length')||Infinity)>9*MiB)return reply(413)
  try{
   const r=await env.LIBRARY.getByName('personal').fetch(req)
   if(r.headers.has('X-Version'))headers['X-Version']=r.headers.get('X-Version')
   return reply(r.status,r.body)
  }catch{return reply(503)}
 }
}
function manifest(doc){
 if(doc?.version!==1||!Array.isArray(doc.books)||!doc.shelves?.length||!doc.wall)throw Error()
 const refs=new Map()
 function art(v){if(v){if(!/^[0-9a-f]{64}$/.test(v))throw Error();refs.set('art/'+v,0)}}
 art(doc.wall.pic)
 for(const b of doc.books){
  art(b.front);art(b.spine);art(b.back)
  const p=b.pdf
  if(!p||p.id.startsWith('polka-builtin-'))continue
  if(!/^[a-z0-9-]{16,64}$/.test(p.id)||!Number.isSafeInteger(p.size)||p.size<1||p.size>1024*MiB)throw Error()
  for(let i=0;i<p.size;i+=chunk)refs.set('pdf/'+p.id+'/'+i/chunk,Math.min(chunk,p.size-i))
 }
 return refs
}
export class Library extends DurableObject {
 constructor(ctx,env){
  super(ctx,env)
  this.db=ctx.storage
  this.db.sql.exec('CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, size INTEGER, tag TEXT)')
  this.db.sql.exec('CREATE TABLE IF NOT EXISTS blocks (path TEXT, n INTEGER, data BLOB, PRIMARY KEY(path,n))')
 }
 query(sql,...args){return Array.from(this.db.sql.exec(sql,...args))}
 read(path){return new Blob(this.query('SELECT data FROM blocks WHERE path=? ORDER BY n',path).map(row=>row.data))}
 write(path,buf,tag=''){
  this.query('DELETE FROM blocks WHERE path=?',path)
  for(let i=0;i<buf.byteLength;i+=MiB)this.query('INSERT INTO blocks VALUES(?,?,?)',path,i/MiB,buf.slice(i,i+MiB))
  this.query('INSERT OR REPLACE INTO files VALUES(?,?,?)',path,buf.byteLength,tag)
 }
 async fetch(req){
  const path=new URL(req.url).pathname.slice(1)
  const state=path==='library'
  if(!state&&!/^(art\/[a-f0-9]{64}|pdf\/[a-z0-9-]{16,64}\/\d{1,3})$/.test(path))return fail(404)
  const version=req.headers.get('X-Version')||'empty'
  const meta=k=>this.query('SELECT size,tag FROM files WHERE path=?',k)[0]
  if(req.method==='GET'){
   const info=meta(path)
   if(!state)return info?new Response(this.read(path)):fail(404)
   return ok(info?.tag||'empty',!info||info.tag===version?null:this.read(path))
  }
  const buf=await req.arrayBuffer()
  if(!buf.byteLength||buf.byteLength>9*MiB)return fail(413)
  if(!state){
   const found=meta(path)
   if(found)return fail(found.size===buf.byteLength?204:409)
   this.db.transactionSync(()=>this.write(path,buf))
   return fail(204)
  }
  let refs
  try{refs=manifest(JSON.parse(new TextDecoder().decode(buf)))}catch{return fail(400)}
  const old=meta(path)
  if((old?.tag||'empty')!==version)return fail(409)
  const prev=old?manifest(JSON.parse(await this.read(path).text())):new Map()
  if((meta(path)?.tag||'empty')!==version)return fail(409)
  for(const [key,size] of refs){
   const file=meta(key)
   if(!file||(size&&file.size!==size))return fail(422)
  }
  const tag=crypto.randomUUID()
  this.db.transactionSync(()=>{
   this.write(path,buf,tag)
   for(const key of prev.keys())if(!refs.has(key)){
    this.query('DELETE FROM blocks WHERE path=?',key)
    this.query('DELETE FROM files WHERE path=?',key)
   }
  })
  return ok(tag)
 }
}
