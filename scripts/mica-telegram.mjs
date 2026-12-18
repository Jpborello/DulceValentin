import {botToken,telegram,secret} from '../src/lib/micaTelegram.mjs';

const token=botToken();
const url='https://www.dulcevalentin.com.ar/api/telegram/mica';
async function main(){
  if(!token)throw Error();
  const bot=await telegram(token,'getMe');
  if(!bot.is_bot)throw Error();
  const check=()=>telegram(token,'getWebhookInfo');
  const current=await check();
  console.log('@'+bot.username, current.url===url?'Webhook de Mica':current.url?'Otro webhook activo':'Sin webhook',current.pending_update_count,'pendientes');
  if(process.argv[2]!=='activar')return;
  if(current.url && current.url!==url){
    console.error('El bot ya está conectado a otro servicio. No se hicieron cambios.');
    process.exitCode=1;return;
  }
  if(process.argv[3]!==bot.username)throw Error();
  const probe=await fetch(url,{method:'POST',redirect:'error',headers:{
    'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret(token)
  },body:'{}'});
  if(probe.status!==200)throw Error();
  await telegram(token,'setWebhook',{url,secret_token:secret(token),allowed_updates:['message'],max_connections:1});
  if((await check()).url!==url)throw Error();
  console.log('Webhook verificado. Vinculá tu cuenta en Supervisión.');
}
main().catch(()=>{
  console.error('Revisá el token exclusivo, el nombre del bot, el despliegue y la conexión. No compartas credenciales.');
  process.exitCode=1;
});
