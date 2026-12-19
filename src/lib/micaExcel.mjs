// Excel de "alias de hoy" para el asistente de Mica (/supervisor y WhatsApp).
// Solo server-side (usa exceljs de Node, no el bundle de navegador).
import {aliasExcelRows} from './micaAnalytics.mjs';

const money=(n)=>Number(n||0);
const MONEY_FMT='"$" #,##0;[Red]-"$" #,##0';

function styleHeader(row){
  row.font={bold:true,color:{argb:'FFFFFFFF'}};
  row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFA8175A'}};
  row.alignment={vertical:'middle'};
  row.height=20;
}

export async function buildAliasExcelFile(db,p){
  const {rows,aliases,staff}=await aliasExcelRows(db,p);
  const names=new Map(staff.map((s)=>[s.id,s.name]));
  const byId=new Map(aliases.map((a)=>[a.id,a]));
  const transfers=rows.filter((r)=>r.payment_method==='transferencia');

  // El paquete completo de exceljs trae el lector de xlsx (unzipper), que a su
  // vez pide @aws-sdk/client-s3 como dependencia opcional no instalada y
  // rompe el build de Next. Esta build solo trae el Workbook para ESCRIBIR
  // (no necesitamos leer xlsx aca), igual que ya se evita en el navegador
  // con exceljs/dist/exceljs.min.js en ventasExport.js.
  const ExcelJS=(await import('exceljs/lib/exceljs.bare.js')).default;
  const wb=new ExcelJS.Workbook();
  wb.creator='Dulce Valentín';
  wb.created=new Date();

  const totalsByAlias=new Map();
  for(const t of transfers){
    const cur=totalsByAlias.get(t.alias_id)||{amount:0,count:0};
    cur.amount+=money(t.amount);
    cur.count+=1;
    totalsByAlias.set(t.alias_id,cur);
  }

  // --- Hoja 1: alias de hoy
  const ws1=wb.addWorksheet('Alias de hoy',{views:[{state:'frozen',ySplit:1}]});
  ws1.columns=[
    {header:'Alias',key:'alias',width:26},
    {header:'Titular',key:'holder',width:22},
    {header:'Banco',key:'bank',width:18},
    {header:'Tope diario',key:'limit',width:14,style:{numFmt:MONEY_FMT}},
    {header:'Recibido hoy',key:'received',width:14,style:{numFmt:MONEY_FMT}},
    {header:'Transferencias',key:'count',width:14},
    {header:'Estado',key:'state',width:14}
  ];
  styleHeader(ws1.getRow(1));
  for(const a of aliases){
    const t=totalsByAlias.get(a.id)||{amount:0,count:0};
    const state=a.archived?'Archivado':!a.active?'Pausado':(a.daily_limit>0&&t.amount>=a.daily_limit)?'Tope alcanzado':'Activo';
    ws1.addRow({alias:a.alias,holder:a.holder||'',bank:a.bank||'',limit:a.daily_limit?Number(a.daily_limit):null,received:t.amount,count:t.count,state});
  }
  if(aliases.length)ws1.autoFilter={from:{row:1,column:1},to:{row:1,column:7}};

  // --- Hoja 2: transferencias del dia, una fila por operacion
  const ws2=wb.addWorksheet('Transferencias',{views:[{state:'frozen',ySplit:1}]});
  ws2.columns=[
    {header:'Hora',key:'hour',width:10},
    {header:'Monto',key:'amount',width:14,style:{numFmt:MONEY_FMT}},
    {header:'Vendedora',key:'seller',width:22},
    {header:'Alias',key:'alias',width:26}
  ];
  styleHeader(ws2.getRow(1));
  for(const t of transfers){
    const hour=new Date(t.created_at).toLocaleTimeString('es-AR',{timeZone:'America/Argentina/Buenos_Aires',hour:'2-digit',minute:'2-digit'});
    ws2.addRow({hour,amount:money(t.amount),seller:names.get(t.seller_id)||'',alias:byId.get(t.alias_id)?.alias||'Sin alias'});
  }
  if(transfers.length)ws2.autoFilter={from:{row:1,column:1},to:{row:1,column:4}};

  const buffer=await wb.xlsx.writeBuffer();
  return {
    name:`alias_${p.to}.xlsx`,
    mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    dataBase64:Buffer.from(buffer).toString('base64')
  };
}
