import {micaDb} from '@/lib/micaServer.mjs';
import {botToken,validSecret,store} from '@/lib/micaTelegram.mjs';
import {handleUpdate} from '@/lib/micaTelegramHandler.mjs';

export const runtime='nodejs';
export const maxDuration=60;
export async function POST(req){
  const token=botToken();
  if(!token||!validSecret(token,req.headers.get('x-telegram-bot-api-secret-token')))return new Response(null,{status:403});
  if(Number(req.headers.get('content-length'))>65536)return new Response(null,{status:413});
  try{
    const db=micaDb();
    await handleUpdate(await req.json(),{db,token,links:store(db)});
    return new Response(null,{status:200});
  }catch{
    // No registrar excepciones de fetch: pueden contener la URL con el token.
    console.error('Telegram Mica: no se pudo completar la entrega');
    return new Response(null,{status:503});
  }
}
