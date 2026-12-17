'use client';
import { useState, useEffect } from 'react';
import { ticketWait } from '@/lib/orderChannels.mjs';

const colors={recent:['#d1fae5','#065f46'],waiting:['#fef3c7','#854d0e'],late:['#fee2e2','#991b1b'],unknown:['#eee','#444']};

export function useTicketClock(active) {
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    if(!active)return;
    setNow(Date.now());
    const timer=setInterval(()=>setNow(Date.now()),10000);
    return ()=>clearInterval(timer);
  },[active]);
  return now;
}

function Badge({level,children}) {
  const [background,color]=colors[level];
  return <span style={{background,color,fontWeight:800,fontSize:'0.78rem',padding:'4px 9px',borderRadius:12,whiteSpace:'nowrap'}}>{children}</span>;
}

export function TicketWait({created,now}) {
  const {level,label}=ticketWait(created,now);
  return <Badge level={level}>Espera · {label}</Badge>;
}

export function WaitSummary({sales,now}) {
  const counts={recent:0,waiting:0,late:0,unknown:0};
  for(const s of sales) counts[ticketWait(s.created_at,now).level]++;
  if(!sales.length)return null;
  return <div style={{display:'flex',flexWrap:'wrap',gap:6,margin:'10px 0'}}>
    <Badge level="late">{counts.late} · 30 min o más</Badge>
    <Badge level="waiting">{counts.waiting} · 15–29 min</Badge>
    <Badge level="recent">{counts.recent} · Menos de 15 min</Badge>
    {!!counts.unknown&&<Badge level="unknown">{counts.unknown} sin hora</Badge>}
  </div>;
}
