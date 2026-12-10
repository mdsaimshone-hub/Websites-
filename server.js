const express=require("express"),{Pool}=require("pg"),bcrypt=require("bcryptjs"),jwt=require("jsonwebtoken"),cron=require("node-cron"),path=require("path");
const {DATABASE_URL,JWT_SECRET,ADMIN_USER,ADMIN_PASS,TG_TOKEN,TG_CHAT,PORT=3000}=process.env;
if(!DATABASE_URL||!JWT_SECRET){console.error("DATABASE_URL ও JWT_SECRET দিতে হবে");process.exit(1)}
const pool=new Pool({connectionString:DATABASE_URL,ssl:process.env.PGSSL==="true"?{rejectUnauthorized:false}:false});
const q=(s,p)=>pool.query(s,p).then(r=>r.rows);
const DEF={packages:[{days:3,price:30,likes:660},{days:5,price:50,likes:1100},{days:7,price:80,likes:1540},{days:15,price:150,likes:3300}],
  instant:{price:5,likes:220},pay_number:"01772665599",api_url:"",api_key:""};
const getCfg=async()=>({...DEF,...((await q("select value from settings where key='cfg'"))[0]?.value||{})});
const tg=t=>{if(TG_TOKEN&&TG_CHAT)fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:TG_CHAT,text:t})}).catch(()=>{})};

// ====== লাইক API: আপনার সার্ভিসের ডকুমেন্টেশন অনুযায়ী এই ফাংশনটা মিলিয়ে নিন ======
async function sendLikes(uid,qty){
  const c=await getCfg();if(!c.api_url)throw new Error("API URL সেট করা নেই");
  const r=await fetch(c.api_url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+c.api_key},
    body:JSON.stringify({key:c.api_key,uid,quantity:qty})});
  if(!r.ok)throw new Error("API সমস্যা "+r.status);return r.text();
}

async function init(){
  await q(`create table if not exists users(id serial primary key,username text unique not null,pass text not null,role text default 'user',balance int default 0,created timestamptz default now())`);
  await q(`create table if not exists requests(id serial primary key,user_id int references users(id),username text,kind text,status text default 'pending',amount int default 0,method text,sender text,trx text,uid text,name text,price int default 0,likes int default 0,days int default 0,days_left int default 0,note text,created timestamptz default now())`);
  await q(`create table if not exists settings(key text primary key,value jsonb)`);
  if(ADMIN_USER&&ADMIN_PASS){const h=await bcrypt.hash(ADMIN_PASS,10);
    await q(`insert into users(username,pass,role) values($1,$2,'admin') on conflict(username) do update set pass=$2,role='admin'`,[ADMIN_USER.toLowerCase(),h])}
}
const sign=u=>jwt.sign({id:u.id,role:u.role,name:u.username},JWT_SECRET,{expiresIn:"30d"});
const auth=role=>(req,res,next)=>{try{const t=jwt.verify((req.headers.authorization||"").slice(7),JWT_SECRET);if(role&&t.role!==role)return res.status(403).json({e:"অনুমতি নেই"});req.u=t;next()}catch{res.status(401).json({e:"আগে লগইন করুন"})}};
const wrap=f=>(req,res)=>f(req,res).catch(e=>{console.error(e);res.status(500).json({e:"সার্ভারে সমস্যা হয়েছে"})});

const app=express();app.use(express.json());app.use(express.static(path.join(__dirname,"public")));

app.post("/api/register",wrap(async(req,res)=>{
  const u=String(req.body.username||"").trim().toLowerCase(),p=String(req.body.password||"");
  if(!/^[\w.@+-]{3,40}$/.test(u)||p.length<6)return res.status(400).json({e:"ইউজারনেম ৩+ অক্ষর ও পাসওয়ার্ড ৬+ অক্ষর দিন"});
  try{const r=await q("insert into users(username,pass) values($1,$2) returning *",[u,await bcrypt.hash(p,10)]);res.json({token:sign(r[0]),role:"user",name:u})}
  catch{res.status(400).json({e:"এই নামে অ্যাকাউন্ট আগে থেকেই আছে"})}}));
app.post("/api/login",wrap(async(req,res)=>{
  const r=(await q("select * from users where username=$1",[String(req.body.username||"").trim().toLowerCase()]))[0];
  if(!r||!(await bcrypt.compare(String(req.body.password||""),r.pass)))return res.status(400).json({e:"ইউজারনেম বা পাসওয়ার্ড ভুল"});
  res.json({token:sign(r),role:r.role,name:r.username})}));

app.get("/api/config",wrap(async(req,res)=>{const c=await getCfg();res.json({packages:c.packages,instant:c.instant,pay_number:c.pay_number})}));
app.get("/api/me",auth(),wrap(async(req,res)=>{
  const u=(await q("select balance from users where id=$1",[req.u.id]))[0];
  res.json({balance:u.balance,orders:await q("select id,kind,status,name,price,uid,days,days_left,created from requests where user_id=$1 and kind!='deposit' order by id desc limit 30",[req.u.id])})}));

app.post("/api/deposit",auth(),wrap(async(req,res)=>{
  const a=parseInt(req.body.amount),{method,sender,trx}=req.body;
  if(!(a>0)||!sender||!trx||!["bKash","Nagad"].includes(method))return res.status(400).json({e:"সব তথ্য দিন"});
  await q("insert into requests(user_id,username,kind,amount,method,sender,trx) values($1,$2,'deposit',$3,$4,$5,$6)",[req.u.id,req.u.name,a,method,String(sender).slice(0,20),String(trx).slice(0,40)]);
  tg(`💰 নতুন ডিপোজিট\nইউজার: ${req.u.name}\n৳${a} · ${method}\nসেন্ডার: ${sender}\nTrxID: ${trx}`);res.json({ok:1})}));

app.post("/api/order",auth(),wrap(async(req,res)=>{
  const c=await getCfg(),uid=String(req.body.uid||"").trim();
  if(!/^\d{4,20}$/.test(uid))return res.status(400).json({e:"সঠিক UID দিন"});
  const inst=req.body.kind==="instant",p=inst?{price:c.instant.price,likes:c.instant.likes,days:0,name:"ইনস্ট্যান্ট অফার"}:c.packages[+req.body.index];
  if(!p)return res.status(400).json({e:"প্যাকেজ পাওয়া যায়নি"});
  if(!p.name)p.name=p.days+" দিনের প্যাকেজ";
  const d=await q("update users set balance=balance-$1 where id=$2 and balance>=$1 returning balance",[p.price,req.u.id]);
  if(!d.length)return res.status(400).json({e:"ব্যালেন্স কম, আগে Add Money করুন"});
  const r=(await q("insert into requests(user_id,username,kind,uid,name,price,likes,days) values($1,$2,$3,$4,$5,$6,$7,$8) returning id",[req.u.id,req.u.name,inst?"instant":"order",uid,p.name,p.price,p.likes,p.days]))[0];
  if(inst){try{await sendLikes(uid,p.likes);await q("update requests set status='done' where id=$1",[r.id])}catch(e){await q("update requests set note=$2 where id=$1",[r.id,e.message])}}
  tg(`🎯 নতুন অর্ডার\nইউজার: ${req.u.name}\nUID: ${uid}\n${p.name} · ৳${p.price} · ${p.likes} লাইক`);
  res.json({ok:1,balance:d[0].balance,instant:inst})}));

app.get("/api/admin/requests",auth("admin"),wrap(async(req,res)=>{
  const dep=req.query.type==="deposit";
  res.json(await q(`select * from requests where kind ${dep?"=":"!="} 'deposit' order by id desc limit 100`))}));
app.post("/api/admin/requests/:id/:act",auth("admin"),wrap(async(req,res)=>{
  const r=(await q("select * from requests where id=$1",[req.params.id]))[0],ok=req.params.act==="approve";
  if(!r||!["approve","reject"].includes(req.params.act))return res.status(400).json({e:"ভুল অনুরোধ"});
  if(r.status!=="pending"&&!(r.kind==="instant"&&r.status!=="done"))return res.json({e:"আগেই হয়ে গেছে"});
  if(r.kind==="deposit"){
    if(ok)await q("update users set balance=balance+$1 where id=$2",[r.amount,r.user_id]);
    await q("update requests set status=$2 where id=$1",[r.id,ok?"approved":"rejected"]);
  }else if(!ok){await q("update users set balance=balance+$1 where id=$2",[r.price,r.user_id]);await q("update requests set status='rejected' where id=$1",[r.id])}
  else if(r.kind==="instant"){try{await sendLikes(r.uid,r.likes);await q("update requests set status='done',note=null where id=$1",[r.id])}catch(e){return res.status(400).json({e:e.message})}}
  else await q("update requests set status='active',days_left=days where id=$1",[r.id]);
  res.json({ok:1})}));

app.get("/api/admin/settings",auth("admin"),wrap(async(req,res)=>{const c=await getCfg();c.api_key=c.api_key?"••••••••":"";res.json(c)}));
app.put("/api/admin/settings",auth("admin"),wrap(async(req,res)=>{
  const o=await getCfg(),b=req.body,n=x=>Math.max(0,parseInt(x)||0);
  const c={...o,pay_number:String(b.pay_number||o.pay_number),api_url:String(b.api_url||""),
    instant:{price:n(b.instant?.price),likes:n(b.instant?.likes)},
    packages:(b.packages||[]).map(p=>({days:n(p.days),price:n(p.price),likes:n(p.likes)})).filter(p=>p.days&&p.price&&p.likes)};
  if(b.api_key&&!String(b.api_key).startsWith("•"))c.api_key=String(b.api_key);
  await q("insert into settings(key,value) values('cfg',$1) on conflict(key) do update set value=$1",[JSON.stringify(c)]);res.json({ok:1})}));

// প্রতিদিন সকাল ৪টায় (ঢাকা) অ্যাক্টিভ অর্ডারের লাইক পাঠানো
cron.schedule("0 4 * * *",async()=>{
  for(const o of await q("select * from requests where status='active' and days_left>0")){
    try{await sendLikes(o.uid,Math.round(o.likes/o.days));
      await q("update requests set days_left=days_left-1,status=case when days_left-1<=0 then 'done' else 'active' end,note=null where id=$1",[o.id])}
    catch(e){await q("update requests set note=$2 where id=$1",[o.id,e.message]);tg(`⚠️ লাইক পাঠানো যায়নি: UID ${o.uid} (${e.message})`)}}
},{timezone:"Asia/Dhaka"});

init().then(()=>app.listen(PORT,()=>console.log("চালু: পোর্ট "+PORT))).catch(e=>{console.error(e);process.exit(1)});
