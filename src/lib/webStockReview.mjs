import {inventoryGroups} from './branchInventory.mjs';

export function sizeWarning(p, groups=inventoryGroups(p)) {
  if (!p.sizes?.length) return '';
  if (groups.some(g=>g.total===null)) return 'Faltan cantidades por talle';
  const total=groups.reduce((n,g)=>n+g.total,0);
  return total===Number(p.stock)?'':'Talles '+total+' · Total '+p.stock;
}

export function visibilityGroups(products) {
  const groups = {all:products, published:[], hidden:[], hiddenStock:[], review:[]};
  for (const p of products) {
    if (sizeWarning(p)) groups.review.push(p);
    if (p.is_active !== false) groups.published.push(p);
    else {
      groups.hidden.push(p);
      if (Number(p.stock)>0) groups.hiddenStock.push(p);
    }
  }
  return groups;
}

// Stock de catálogo = Principal + reserva física web. Bebés queda fuera de esta conciliación.
export async function countWorkbook(products) {
  const ExcelJS = (await import('exceljs/dist/exceljs.min.js')).default;
  const book = new ExcelJS.Workbook();
  book.calcProperties.fullCalcOnLoad = true;
  const sheet = book.addWorksheet('Conteo');
  sheet.views = [{state:'frozen',xSplit:2,ySplit:4}];
  const fill = color => ({type:'pattern',pattern:'solid',fgColor:{argb:'FF'+color}});
  const title = (row, text, bg, color) => {
    sheet.mergeCells('A'+row+':K'+row);
    const cell=sheet.getCell('A'+row);
    cell.value=text;
    cell.fill=fill(bg);
    cell.font={bold:true,color:{argb:'FF'+color},size:row===1?15:11};
    sheet.getRow(row).height=row===1?28:20;
  };
  title(1,'Dulce Valentín  /  Conteo físico  ·  '+new Date().toLocaleDateString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'}),'302142','FFFFFF');
  title(2,'Principal incluye ambas plantas. Contá aparte la mercadería reservada para web. Excluí Bebés. Escribí 0 cuando no haya unidades.','F3EDF6','402654');
  title(3,'El saldo registrado aparece una vez por artículo. Diferencia = conteo completo menos catálogo. Si se mueve mercadería durante el conteo, revisá el saldo.','F3EDF6','402654');
  const header=sheet.addRow(['Código','Artículo','Categoría','En la web','Talle','Color','Registrado','Principal','Depósito web','Diferencia','Observaciones']);
  header.height=23;
  header.eachCell(c=>{c.fill=fill('91285E');c.font={bold:true,color:{argb:'FFFFFFFF'}};});
  [17,40,20,15,14,21,16,15,18,16,32].forEach((width,i)=>{sheet.getColumn(i+1).width=width;});
  for (const p of products) {
    const first=sheet.rowCount+1;
    const groups=inventoryGroups(p);
    for (const g of groups) for (const v of g.variants) {
      const row=sheet.addRow([String(p.code||p.id),p.name,p.category,p.is_active===false?'Oculto':'Publicado',v.size||'Único',v.color||'—']);
      for (const k of [8,9]) {
        const c=row.getCell(k);
        c.fill=fill('FFF1CB');
        c.dataValidation={type:'whole',operator:'between',formulae:[0,999999],allowBlank:true,showErrorMessage:true,error:'Ingresá unidades enteras desde cero.'};
      }
    }
    const last=sheet.rowCount;
    const warning=sizeWarning(p,groups);
    if(warning) sheet.getCell('K'+first).value=warning;
    sheet.getCell('G'+first).value=Number(p.stock||0);
    const range='H'+first+':I'+last;
    sheet.getCell('J'+first).value={formula:'IF(COUNT('+range+')='+2*(last-first+1)+',SUM('+range+')-G'+first+',"Pendiente")'};
    for(const col of ['G','J']) sheet.getCell(col+first).fill=fill('E4F5EE');
  }
  return book;
}
