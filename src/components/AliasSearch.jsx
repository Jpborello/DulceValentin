'use client';

import { Search, X } from 'lucide-react';

export default function AliasSearch({value, onChange, label='Buscar alias, titular o banco', count, disabled=false}) {
  return <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',width:'100%',margin:'6px 0'}}>
    <label style={{display:'flex',alignItems:'center',gap:8,padding:'0 10px',background:'var(--bg-card)',color:'var(--text-muted)',border:'1px solid var(--border-color)',borderRadius:10,flex:'1 1 220px',minWidth:0}}>
      <Search size={15} aria-hidden="true"/>
      <input type="search" aria-label={label} placeholder={label} value={value} disabled={disabled}
        autoComplete="off" onChange={e=>onChange(e.target.value)}
        onKeyDown={e=>{
          e.stopPropagation();
          if(e.key==='Enter') e.preventDefault();
          if(e.key==='Escape'){e.preventDefault();onChange('');}
        }}
        style={{width:'100%',minWidth:0,background:'transparent',color:'var(--text-main)',border:0,fontSize:'0.86rem',padding:'10px 0'}}/>
    </label>
    {value && <button type="button" aria-label="Limpiar búsqueda" disabled={disabled} onClick={()=>onChange('')}
      style={{padding:7,color:'var(--text-muted)',cursor:'pointer'}}><X size={16}/></button>}
    {value.trim() && count!=null && <small role="status">{count ? count+' resultados' : 'Sin coincidencias'}</small>}
  </div>;
}
