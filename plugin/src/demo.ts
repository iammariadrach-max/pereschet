import { formatMoney } from './calc';

// Synthetic, deliberately inconsistent receipt. No role metadata is supplied to the scanner.
export const screens = [
  {name:'Ввод', title:'Новый перевод', action:'Продолжить', rows:[
    ['Сумма перевода',1000000], ['На карте',5000000], ['Комиссия',10000], ['Предыдущий платёж',1000000]]},
  {name:'Подтверждение', title:'Проверьте перевод', action:'Подтвердить', rows:[
    ['Получателю',1000000], ['Комиссия банка',10000], ['К списанию',1010000], ['Останется на карте',3990000]]},
  {name:'Чек', title:'Перевод выполнен', action:'Готово', rows:[
    ['Зачислено',800000], ['Комиссия',10000], ['Списано',-1010000], ['Остаток',3990000]]},
] as const;

const regular={family:'Inter',style:'Regular'}, bold={family:'Inter',style:'Semi Bold'};
const paint=(hex:string):SolidPaint[]=>[{type:'SOLID',color:figma.util.rgb(hex)}];

export async function makeDemo(page:PageNode, current:()=>boolean) {
  const available=()=>current() && page.id===figma.currentPage.id && !page.selection.length && !page.children.length;
  if (!available()) return;
  await Promise.all([regular,bold].map(font=>figma.loadFontAsync(font)));
  if (!available()) return;
  const nodes:SceneNode[]=[], roots:FrameNode[]=[];
  function box(parent:FrameNode|null,name:string,x:number,y:number,w:number,h:number,bg:string,r:number) {
    const f=figma.createFrame();
    nodes.push(f);
    if (parent) parent.appendChild(f);
    f.name=name; f.resize(w,h); f.x=x; f.y=y; f.cornerRadius=r; f.fills=paint(bg);
    return f;
  }
  function text(parent:FrameNode,name:string,value:string,x:number,y:number,size:number,color:string,
                weight=regular,align:'LEFT'|'RIGHT'|'CENTER'='LEFT') {
    const t=figma.createText();
    nodes.push(t);
    parent.appendChild(t);
    t.fontName=weight; t.fontSize=size; t.characters=value; t.name=name;
    t.x=Math.round(x-(align==='RIGHT'?t.width:align==='CENTER'?t.width/2:0));
    t.y=Math.round(y-t.height/2); t.fills=paint(color);
    return t;
  }
  try {
    screens.forEach((s,i)=>{
      const ink='#242037', muted='#625E76', purple='#5643AC';
      const root=box(null,'0'+(i+1)+' '+s.name,120+i*438,120,390,590,'#F5F4FB',30);
      roots.push(root);
      text(root,'Продукт','ИРИС',24,34,15,purple,bold);
      text(root,'Шаг','0'+(i+1)+'   /   03',366,34,13,muted,bold,'RIGHT');
      text(root,'Заголовок',s.title,24,90,27,ink,bold);
      const hero=box(root,'Перевод',18,130,354,142,i===2?'#DAF3E9':'#E6E0FF',22);
      const list=box(root,'Детали',18,288,354,180,'#FFFFFF',22);
      s.rows.forEach(([label,value],j)=>{
        const row=j===0?hero:box(list,'Строка '+j,0,60*(j-1),354,60,'#FFFFFF',20);
        text(row,'Подпись',label,20,j===0?37:30,14,muted);
        const t=text(row,label,formatMoney(value),j===0?20:334,j===0?88:30,j===0?36:16,ink,bold,j===0?'LEFT':'RIGHT');
        if (j>0) {
          t.resize(149,24); t.x=185; t.textAlignHorizontal='RIGHT'; t.textAutoResize='HEIGHT';
        }
      });
      const cta=box(root,'Действие',18,505,354,58,purple,29);
      text(cta,'Кнопка',s.action,177,29,16,'#FFFFFF',bold,'CENTER');
    });
    page.selection=roots;
    return roots;
  } catch (error) {
    let incomplete=false;
    for (const n of nodes.reverse()) {
      try { if (!n.removed) n.remove(); } catch { incomplete=true; }
    }
    if (incomplete) throw new Error('Проверьте страницу. Не все демо-слои удалось удалить.');
    throw error;
  }
}
