import {createHash,randomInt,randomUUID} from 'node:crypto';
import {money} from './micaReports.mjs';

const normalize=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ');
const hash=s=>createHash('sha256').update(s).digest('hex');
const label='[a-z0-9][a-z0-9.-]{4,18}[a-z0-9]';
const amount='(\\d{1,3}(?:\\.\\d{3})+|\\d+|un|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|cincuenta|cien)( mil)?';
// Tope diario opcional en la misma frase (ej: "...con tope 300.000" / "...limite de 500 mil").
const limitClause='(?: (?:con )?(?:tope|limite|límite)(?: diario)?(?: de)? \\$?'+amount+'(?: pesos)?)?';
const aliasCommand=new RegExp('^(agrega|agregar|activa|activar|pausa|pausar|cambia|cambiar|modifica|modificar|reemplaza|reemplazar) (?:un |el )?alias(?: del dia| de hoy)?(?: el alias)? ('+label+')(?: (?:por|a) ('+label+'))?'+limitClause+'(?: para hoy| hoy)?$');
const names='([a-z]+(?: [a-z]+){0,3}?)';
const employee='(?:(?:la )?(?:vendedora|venderoa) )?'+names;
const detail='(?: de| por)? \\$?\\s*'+amount+'(?: pesos)? (?:en concepto de |por |de |en |para )?(?:ropa|indumentaria|indurmentria|indumentría)(?: hoy)?$';
const advance=[
  new RegExp('^'+employee+' (?:saco|retiro|pidio) (?:un )?vale'+detail),
  new RegExp('^(?:(?:carga|agrega|registra|asigna|asignale|cargale|dale) )?(?:un )?vale (?:para |a )?'+employee+detail),
  new RegExp('^(?:cargale|asignale|dale) a '+employee+' (?:un )?vale'+detail)
];
const numbers={un:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10,quince:15,veinte:20,treinta:30,cincuenta:50,cien:100};
export const help='Para registrar cambios escribí:\n• Vale Caren 10.000 por indumentaria\n• Agregá el alias mili.x.x\n• Agregá el alias mili.x.x con tope 300.000\n• Cambiá el alias anterior.mp por nuevo.mp\n• Pausá el alias mili.x.x\nTe voy a pedir confirmación antes de guardar.';

export function parseAction(text){
  const raw=text.toLowerCase().trim().replace(/\s+/g,' ');
  const s=normalize(raw).replace(/^por favor,? /,'').replace(/[!]$/,'');
  const confirm=s.match(/^\/?confirmar (\d{6})$/);
  if(confirm)return {kind:'confirm',code:confirm[1]};
  if(/^\/?cancelar$/.test(s))return {kind:'cancel'};
  if(/^\/?confirm/.test(s))return {error:'Escribí CONFIRMAR seguido de los seis dígitos del resumen.'};
  if(/\balias\b/.test(s)&&/^(?:agreg|activ|paus|cambi|modific|reemplaz|quita|elimin|carg)/.test(s)){
    // Nunca corregir ni normalizar el destino de un cobro.
    const a=s.match(aliasCommand);
    const tokens=raw.split(' ');
    if(!a||!tokens.includes(a[2])||(a[3]&&!tokens.includes(a[3])))return {error:help};
    const kind=/^paus/.test(a[1])?'pause':/^(?:agreg|activ)/.test(a[1])?'add':'replace';
    if((kind==='replace')!==!!a[3]||a[2]===a[3])return {error:help};
    let dailyLimit=null;
    if(a[4]){
      if(kind==='pause')return {error:help}; // pausar no toca el tope
      const n=(numbers[a[4]]??Number(a[4].replaceAll('.','')))*(a[5]?1000:1);
      if(!Number.isInteger(n)||n<1||n>1e9||(a[5]&&a[4].includes('.')))return {error:help};
      dailyLimit=n;
    }
    return kind==='add'?{kind,alias:a[2],dailyLimit}:{kind,old:a[2],alias:a[3],dailyLimit};
  }
  if(!/\bvale\b/.test(s))return null;
  for(const pattern of advance){
    const match=s.replace(/[.,]$/,'').match(pattern);
    if(!match)continue;
    const value=(numbers[match[2]]??Number(match[2].replaceAll('.','')))*(match[3]?1000:1);
    if(!Number.isInteger(value)||value<1||value>1e9||match[3]&&match[2].includes('.'))break;
    return {kind:'advance',name:match[1],amount:value};
  }
  return {error:'Solo puedo registrar vales de indumentaria de hoy. Ejemplo: Vale Caren 10.000 por indumentaria.'};
}

export async function actionReply({text,voice,db,store,current,c,today,now,verify}){
  const req=parseAction(text);
  if(!req)return null;
  if(req.error)return req.error;
  if(req.kind==='cancel'){
    return await store.save(current,{pending:null})?'Solicitud cancelada.':'La solicitud cambió. Revisá el último mensaje.';
  }
  if(req.kind==='confirm'){
    if(voice)return 'Por seguridad, escribí la confirmación con el teclado.';
    const p=current.pending;
    if(!p||p.expires<=now||p.date!==today||p.owner!==c.owner)return 'No hay una solicitud vigente. Volvé a pedir el cambio.';
    if(hash(req.code)!==p.hash){
      await store.save(current,{pending:null});
      return 'Código incorrecto. Volvé a pedir el cambio.';
    }
    if(!await verify())return 'No pude verificar el acceso.';
    const {data,error}=await db.rpc('mica_apply_action',{p_revision:current.revision,p_binding:c.binding,p_owner:c.owner,p_hash:p.hash});
    if(error)throw error;
    if(data!=='ok')return 'La solicitud venció o los datos cambiaron. Revisá Ventas antes de volver a pedirla.';
    return '✅ Registrado · '+p.date+'\n'+p.summary;
  }
  let op,summary;
  if(req.kind==='advance'){
    const {data,error,count}=await db.from('staff').select('id,name',{count:'exact'}).eq('active',true).eq('role','vendedora');
    if(error||count!==data.length)throw Error('Equipo incompleto');
    const matches=data.filter(x=>normalize(x.name)===req.name||normalize(x.name).startsWith(req.name+' '));
    if(matches.length!==1)return 'Necesito identificar una sola vendedora activa. Usá el nombre completo de Equipo.';
    const seller=matches[0];
    op={...req,seller:seller.id,name:seller.name};
    summary='Vale de indumentaria · '+seller.name+'\nDescuento del saldo: '+money(req.amount)+'. Sin movimiento de caja ni stock.';
  }else{
    if(voice)return 'Para evitar errores en el destino, escribí el alias con el teclado.\n'+help;
    const {data,error,count}=await db.from('payment_aliases').select('id,alias,updated_at,active,archived,daily_limit,min_amount,max_amount',{count:'exact'});
    if(error||count!==data.length)throw Error('Lista incompleta');
    const find=name=>data.filter(x=>x.alias.toLowerCase()===name);
    const old=find(req.old),target=find(req.alias);
    if(req.old&&(old.length!==1||!old[0].active||old[0].archived))return 'No encontré un único alias activo con ese nombre. Revisá Ventas.';
    if(target.length>1)return 'Hay alias repetidos. Revisalos en Ventas.';
    const a=target[0];
    op={...req,oldId:old[0]?.id,oldVersion:old[0]?.updated_at,targetId:a?.id,version:a?.updated_at};
    const actions=[];
    if(req.old)actions.push('Pausar '+req.old+' conservando sus cobros.');
    if(req.alias)actions.push((a?'Activar hoy ':'Agregar hoy ')+req.alias+
      (req.dailyLimit
        ? ' con tope diario de '+money(req.dailyLimit)+(a?' (reemplaza el tope anterior).':'.')
        : (a?' conservando sus reglas.':' sin límites configurados.'))+
      '\nVerificá el destino antes de confirmar. El sistema no valida el titular bancario.');
    summary=actions.join('\n');
  }
  const code=String(randomInt(100000,1000000));
  const pending={op,summary,owner:c.owner,id:randomUUID(),hash:hash(code),date:today,expires:now+180000};
  if(!await store.save(current,{pending}))return 'Llegó otra solicitud. Volvé a pedir el cambio.';
  return 'Pendiente · '+today+'\n'+summary+'\nEscribí CONFIRMAR '+code+' en 3 minutos o CANCELAR. Solo vale el último código.';
}
