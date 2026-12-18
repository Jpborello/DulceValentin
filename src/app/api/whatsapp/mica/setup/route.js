import {createHash,randomUUID} from 'node:crypto';
import {micaDb} from '@/lib/micaServer.mjs';
import {config,groupStatus,storage} from '@/lib/micaWhatsapp.mjs';

export const runtime='nodejs';
export const maxDuration=40;
const reply=(stage,status=200)=>Response.json({stage},{status,headers:{'Cache-Control':'no-store'}});
const destination='https://www.dulcevalentin.com.ar/api/whatsapp/mica';

// One-use authorization issued by a database administrator while the bot is off.
// The client cannot supply a destination, phone, group, or instance.
export async function POST(req){
  const token=req.headers.get('x-mica-setup')||'';
  if(process.env.VERCEL_ENV!=='production'||!/^\d{13}\.[a-f0-9]{64}$/.test(token))return reply('denied',403);
  const age=Date.now()-Number(token.slice(0,13));
  if(age<0||age>300000)return reply('denied',403);
  let stage='authorization';
  try{
    const db=micaDb();
    const binding='setup:'+createHash('sha256').update(token).digest('hex');
    const {data,error}=await db.from('mica_whatsapp').update({binding:null,revision:randomUUID()})
      .eq('id',1).eq('enabled',false).eq('binding',binding).select('id').maybeSingle();
    if(error||!data)return reply('denied',403);
    const c=config(process.env.MICA_WA_SECRET);
    if(!c||c.url!=='https://evolution.srv2036446.hstgr.cloud'||c.instance!=='dulcevalentin-mica')return reply('configuration',409);
    stage='owner';
    if(!await storage(db,c.owner).allowed())return reply(stage,403);
    stage='group';
    const status=await groupStatus(c);
    if(status!=='private')return reply(status,409);
    const request=async(method,body)=>fetch(c.url+'/webhook/'+method+'/'+c.instance,{
      method:body?'POST':'GET',headers:{apikey:c.key,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)
    });
    stage='inspect';
    const before=await request('find');
    if(!before.ok)return reply('inspect-'+before.status,409);
    const prior=await before.json();
    if(prior?.url&&prior.url!==destination)return reply('existing-hook',409);
    if(req.headers.get('x-mica-action')!=='connect')return reply('private');
    stage='configure';
    const webhook={enabled:true,url:destination,headers:{'x-mica-secret':process.env.MICA_WA_SECRET},
      byEvents:false,base64:true,events:['MESSAGES_UPSERT']};
    const saved=await request('set',{webhook});
    if(!saved.ok)return reply('configure-'+saved.status,409);
    stage='verify';
    const after=await request('find');
    const hook=await after.json();
    if(!after.ok||hook?.url!==destination||!hook.enabled||hook.headers?.['x-mica-secret']!==process.env.MICA_WA_SECRET||
       hook.webhookByEvents||hook.byEvents||hook.events?.length!==1||hook.events[0]!=='MESSAGES_UPSERT'){
      const off=await request('set',{webhook:{...webhook,enabled:false}});
      return reply(off.ok?'unverified-disabled':'check-hook',409);
    }
    return reply('connected');
  }catch{return reply(stage,503);}
}
