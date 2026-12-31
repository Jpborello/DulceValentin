import {config,receive} from '@/lib/micaWhatsapp.mjs';
import {micaDb} from '@/lib/micaServer.mjs';
import {micaEnabled} from '@/lib/micaPause.mjs';

export const runtime='nodejs';
export const maxDuration=60;

export async function POST(req){
  if(!micaEnabled)return new Response(null,{status:200});
  const c=config(req.headers.get('x-mica-secret'));
  if(!c)return new Response(null,{status:403});
  const limit=3000000;
  if(Number(req.headers.get('content-length'))>limit)return new Response(null,{status:413});
  let body;
  try{
    const parts=[];
    let size=0;
    for await(const part of req.body){
      size+=part.length;
      if(size>limit)return new Response(null,{status:413});
      parts.push(part);
    }
    body=JSON.parse(Buffer.concat(parts).toString());
  }catch{return new Response(null,{status:400});}
  try{
    await receive(body,c,{db:micaDb()});
    return new Response(null,{status:200});
  }catch{
    console.error('WhatsApp Mica: error de procesamiento o entrega');
    return new Response(null,{status:503});
  }
}
