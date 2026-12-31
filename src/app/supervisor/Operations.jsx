'use client';

import {expansionEnabled} from '@/lib/expansion.mjs';
import {useRef} from 'react';
import {House, Store, Banknote, Users, Ellipsis, X, Truck, ArrowUpRight, CircleAlert, ChevronRight, Bell, Clock3} from 'lucide-react';
import {branchTotals,methods} from '@/lib/supervisorBranches.mjs';
import './operations.css';

const primary=[
  {id:'home',label:'Inicio',icon:House},
  {id:'stores',label:'Locales',icon:Store},
  {id:'cash',label:'Cajas',icon:Banknote},
  {id:'team',label:'Equipo',icon:Users}
].filter(t=>expansionEnabled||t.id!=='stores');
const secondary=[{id:'shipments',label:'Mercadería',icon:Truck},{id:'alerts',label:'Alertas',icon:Bell}].filter(t=>expansionEnabled||t.id!=='shipments');
export const operationTabs=[...primary,...secondary].map(t=>t.id);
const when=iso=>new Date(iso).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
const title={home:'Cobros de caja',stores:'Locales y plantas',cash:'Turnos y cierres',team:'Equipo y comisiones',shipments:'Mercadería entre locales',alerts:'Alertas'};
const states={requested:'Solicitado',reserved:'Reservado',sent:'En tránsito',partial:'Recepción parcial'};

export function Navigation({tabs,active,go}) {
  const dialog=useRef(null);
  const extra=[...secondary,...tabs];
  const button=({id,label,icon:Icon,count})=><button key={id} type="button" aria-current={active===id?'page':undefined}
    onClick={()=>{dialog.current?.close();go(id);}}>
    <Icon size={19}/><span>{label}</span>{count!=null&&<small>{count}</small>}
  </button>;
  return <>
    <nav className="dv-rail" style={{"--nav-count":primary.length+1}} aria-label="Supervisión">
      <div className="dv-primary">{primary.map(button)}</div>
      <div className="dv-extra">{extra.map(button)}</div>
      <button type="button" className="dv-more" aria-haspopup="dialog" aria-current={extra.some(t=>t.id===active)?'page':undefined}
        onClick={()=>dialog.current?.showModal()}><Ellipsis size={20}/>Más</button>
    </nav>
    <dialog ref={dialog} className="dv-sheet" aria-label="Más secciones" onClick={e=>{if(e.target===dialog.current)dialog.current.close();}}>
      <div><header><strong>Más secciones</strong><button type="button" aria-label="Cerrar menú" onClick={()=>dialog.current.close()}><X size={20}/></button></header>
      {extra.map(button)}</div>
    </dialog>
  </>;
}

function Payments({values,money,hidden}){
  const total=Object.values(values).reduce((a,b)=>a+Number(b||0),0);
  return <div className="dv-pay">
    {!hidden && total>0 && <div className="dv-stripe" aria-hidden="true">{Object.keys(methods).map(k=>
      <i key={k} className={'dv-'+k} style={{width:100*values[k]/total+'%'}}/>)}</div>}
    {Object.entries(methods).map(([k,label])=><div key={k} className="dv-line">
      <span><i className={'dv-dot dv-'+k}/>{label}</span><b>{money(values[k])}</b>
    </div>)}
  </div>;
}

export default function Operations({snapshot,tab,go,selected,onSelect,money,hidden,range,loading}){
  if(!snapshot)return <section className="sv-panel" role="status"><h2>{title[tab]}</h2>{loading?'Cargando locales…':<>
    <p>No se pudo actualizar esta sección. Volvé a intentar con el botón de actualizar.</p>
    <p>Podés seguir consultando ventas, alias y movimientos en el libro general.</p>
    <button type="button" className="sv-btn sv-btn--mag" onClick={()=>go('metrics')}>Abrir libro de ventas</button>
  </>}</section>;
  const {branches,shipments,asOf,legacy}=snapshot;
  const scope=branches.some(b=>b.id===selected)?selected:'all';
  const visible=branches.filter(b=>scope==='all'||b.id===scope);
  const totals=branchTotals(visible);
  const name=id=>branches.find(b=>b.id===id)?.name || id;
  const moves=shipments.filter(t=>scope==='all'||t.from===scope||t.to===scope);
  const alerts=[];
  for(const b of visible){
    if(b.oldest&&Date.parse(asOf)-Date.parse(b.oldest)>1800000)
      alerts.push({target:'cash',text:b.name+' · Hay tickets pendientes desde '+when(b.oldest)});
    for(const shift of b.closes) if(Number(shift.difference)!==0)
      alerts.push({target:'cash',text:b.name+' · Diferencia de '+money(shift.difference)+' en el cierre del '+when(shift.closed_at)});
  }
  for(const t of moves) if(t.state==='partial')
    alerts.push({target:'shipments',text:'Remito '+t.id+' · Faltan recibir '+t.outstanding+' unidades'});
  const home=tab==='home';
  const jump=(next,id)=>{if(id)onSelect(id);go(next);};
  const headline=(text,target)=><div className="dv-line"><h3>{text}</h3>
    {home&&<button type="button" className="sv-link" onClick={()=>go(target)}>Ver detalle <ArrowUpRight size={15}/></button>}</div>;
  return <div className="dv-ops">
    <div className="dv-line dv-heading">
      <h2>{title[tab]}</h2>
      {legacy||!expansionEnabled?<strong>Principal</strong>:<select aria-label="Filtrar por local" value={scope} onChange={e=>onSelect(e.target.value)}>
        <option value="all">Todos los locales</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
      </select>}
    </div>
    {expansionEnabled&&legacy&&tab!=='shipments'&&<small>Solo Principal · Los tickets actuales no distinguen planta. Bebés está pendiente de habilitación.</small>}
    {home&&<>
      <section className="dv-lead">
        <div><span className="sv-label">Venta presencial · {range}</span>
          <div className="sv-num dv-amount">{money(totals.total)}</div>
          <p>{totals.count} tickets cobrados · {totals.units} artículos</p>
          <small>Promedio por ticket <b>{money(totals.count?totals.total/totals.count:0)}</b></small>
        </div>
        <Payments values={totals.payments} money={money} hidden={hidden}/>
      </section>
      <div className="dv-quick">
        <button onClick={()=>go('cash')}><Clock3 size={17}/>{totals.pending} por cobrar</button>
        {expansionEnabled&&!legacy&&<button onClick={()=>go('shipments')}><Truck size={17}/>{moves.reduce((s,t)=>s+(['sent','partial'].includes(t.state)?t.outstanding:0),0)} en tránsito</button>}
        <button onClick={()=>go('alerts')} className={alerts.length?'dv-flag':''}><Bell size={17}/>{alerts.length} alertas</button>
      </div>
    </>}
    {expansionEnabled&&(home||tab==='stores')&&<>
      {headline('Ventas por local','stores')}
      <div className="dv-stores">{visible.map(b=><section className="sv-panel" key={b.id}>
        <div className="dv-line"><h3>{b.name}</h3><span className={'dv-state '+(b.shift?'dv-open':'')}>{!b.enabled?'En prueba':b.shift?'Caja abierta':'Sin turno abierto'}</span></div>
        <div className="sv-num dv-subtotal">{money(b.total)}</div>
        <small>{b.count} tickets · {b.units} artículos</small>
        <div className="dv-floors">{b.floors.map(f=><div className="dv-line" key={f.name}><span>{f.name}</span><b>{money(f.total)}</b></div>)}</div>
        {!home&&<><Payments values={b.payments} money={money} hidden={hidden}/>
          <p>Comisiones del período <b>{money(b.commission)}</b></p></>}
        <button className="sv-link" type="button" onClick={()=>jump('cash',b.id)}>Caja y cierres <ChevronRight size={15}/></button>
      </section>)}</div>
      {!legacy&&<small>Los tickets anteriores sin local se atribuyen a Principal. Las ventas sin planta identificada se muestran aparte.</small>}
    </>}
    {tab==='cash'&&totals.closing.count>0&&<section className="sv-panel">
      <h3>Cierres de caja · {range}</h3>
      <p>{totals.closing.count} cierres · {totals.closing.discrepancies} con diferencia</p>
      <div className="dv-line"><span>Efectivo esperado</span><b>{money(totals.closing.expected)}</b></div>
      <div className="dv-line"><span>Efectivo contado</span><b>{money(totals.closing.counted)}</b></div>
      <div className="dv-line"><strong>Diferencia neta</strong><b className={totals.closing.difference?'sv-c-bad':''}>{money(totals.closing.difference)}</b></div>
    </section>}
    {tab==='cash'&&visible.map(b=><section className="sv-panel" key={b.id}>
      <div className="dv-line"><h3>{b.name}</h3><strong>{b.pending} pendientes ahora</strong></div>
      {b.shift?<><p>Abierta por {b.shift.cashier_name} · {when(b.shift.opened_at)}</p>
        <div className="dv-line"><span>Fondo inicial</span><b>{money(b.shift.initial_cash)}</b></div>
        <div className="dv-line"><span>Ventas del turno</span><b>{money(b.shift.sales_total)}</b></div>
        <Payments values={{efectivo:b.shift.sales_cash,transferencia:b.shift.sales_transfer,tarjeta:b.shift.sales_card,otro:b.shift.sales_other}} money={money} hidden={hidden}/>
        <div className="dv-line"><span>Ingresos / retiros</span><b>{money(b.shift.cash_in_total)} / {money(b.shift.withdrawals_total)}</b></div>
        <div className="dv-line"><strong>Efectivo esperado</strong><b>{money(b.shift.expected_cash)}</b></div></>:<p>{b.enabled?'Sin turno abierto en este momento.':'Ventas todavía deshabilitadas.'}</p>}
      {legacy&&<p>Los cobros históricos figuran en Inicio. Solo se muestran cierres de turnos registrados en caja.</p>}
      <h4>Cierres · {range}</h4>
      {!b.closes.length&&<small>Sin cierres registrados en el período.</small>}
      {b.closes.map(s=><details key={s.id} className="dv-close">
        <summary>{when(s.closed_at)} · {s.cashier_name} · <b className={Number(s.difference)?'sv-c-bad':'sv-c-ok'}>{Number(s.difference)?'Diferencia '+money(s.difference):'Sin diferencia'}</b></summary>
        {Object.entries({sales_total:'Ventas',initial_cash:'Fondo inicial',sales_cash:'Efectivo',sales_transfer:'Transferencias',sales_card:'Tarjeta',sales_other:'Otros',cash_in_total:'Ingresos',withdrawals_total:'Retiros',expected_cash:'Esperado',counted_cash:'Contado'}).map(([k,v])=><div key={k} className="dv-line"><span>{v}</span><b>{money(s[k])}</b></div>)}
      </details>)}
    </section>)}
    {(home||tab==='team')&&<section className="sv-panel">
      {headline('Ventas por persona','team')}
      {!home&&<p>Comisiones de caja · {range} · <b>{money(totals.commission)}</b></p>}
      {!totals.team.length&&<p>Sin tickets cobrados en el período.</p>}
      {totals.team.slice(0,home?3:undefined).map((p,i)=><div className="dv-person" key={p.id||'none'}>
        <span>{String(i+1).padStart(2,'0')}</span><div><strong>{p.name}</strong><small>{p.count} tickets · Comisión {money(p.commission)}</small></div><b>{money(p.total)}</b>
        {expansionEnabled&&!home&&visible.flatMap(b=>b.team.filter(x=>x.id===p.id).map(x=><small key={b.id}>{b.name} · {money(x.total)} vendidos · {money(x.commission)} de comisión</small>))}
      </div>)}
    </section>}
    {tab==='shipments'&&<section className="sv-panel"><h3>Remitos abiertos ahora</h3>
      {legacy&&<p>Los remitos entre Principal y Bebés estarán disponibles cuando se habilite la gestión de sucursales.</p>}
      {!legacy&&!moves.length&&<p>No hay traslados pendientes.</p>}
      {moves.map(t=><div className="dv-close" key={t.id}>
        <div className="dv-line"><strong>TR-{String(t.id).padStart(6,'0')} · {states[t.state]}</strong><b>{t.outstanding} unidades</b></div>
        <small>{name(t.from)} → {name(t.to)} · {when(t.created)}{t.reason==='cliente'?' · Cliente esperando':''}</small>
      </div>)}</section>}
    {tab==='alerts'&&<section className="sv-panel"><h3>Revisiones pendientes</h3>
      <p>Tickets de más de 30 minutos{!legacy&&' y recepciones parciales actuales'}. Diferencias de cierres del período elegido.</p>
      {!alerts.length&&<p>Sin avisos para revisar.</p>}
      {alerts.map((a,i)=><button type="button" key={i} className="dv-alert-row" onClick={()=>go(a.target)}><CircleAlert size={18}/>{a.text}<ChevronRight size={16}/></button>)}
    </section>}
    <small>Los cobros de caja pueden estar incluidos en el libro de ventas. Consultalos por separado para evitar duplicaciones.</small>
  </div>;
}
