import { formatMoney } from './calc';

declare const __LOGO_SVG__: string;

// The receipt is deliberately stale. The previous payment shares the original
// amount but must remain independent. No roles are passed to the scanner.
export const screens = [
  {name:'Ввод', title:'Новый перевод', action:'Продолжить', rows:[
    ['Сумма перевода',1000000], ['На карте',5000000], ['Комиссия',10000], ['Предыдущий платёж',1000000]]},
  {name:'Подтверждение', title:'Проверьте перевод', action:'Подтвердить перевод', rows:[
    ['К зачислению',1000000], ['Комиссия',10000], ['К списанию',1010000], ['Останется на карте',3990000]]},
  {name:'Чек', title:'Перевод выполнен', action:'Готово', rows:[
    ['Зачислено',800000], ['Комиссия',10000], ['Списано',-1010000], ['Остаток на карте',3990000]]},
] as const;

const ink='#272526', muted='#625C60', paper='#F5F3EF';
const paint=(hex:string):SolidPaint[]=>[{type:'SOLID',color:figma.util.rgb(hex)}];
const stop=(position:number,hex:string,a=1):ColorStop=>({position,color:{...figma.util.rgb(hex),a}});
const gradient=(gradientStops:ColorStop[],vertical=false):GradientPaint=>({
  type:'GRADIENT_LINEAR',gradientStops,
  gradientTransform:vertical?[[0,1,0],[-1,0,1]]:[[1,0,0],[0,1,0]]
});
const shadow=(button=false):DropShadowEffect[]=>[{
  type:'DROP_SHADOW',visible:true,blendMode:'NORMAL',radius:button?8:18,
  offset:{x:0,y:button?3:6},color:{...figma.util.rgb('#412431'),a:button ? .12 : .045}
}];

async function loadPair(family:string,style:string){
  const pair=[{family,style:'Regular'},{family,style}];
  await Promise.all(pair.map(font=>figma.loadFontAsync(font)));
  return pair;
}

// Text in editable Figma frames uses the editor's fonts, not the iframe's CSS.
async function fonts(){
  try {return await loadPair('Manrope','SemiBold');}
  catch {
    try {return await loadPair('Manrope','Semi Bold');}
    catch {return loadPair('Inter','Semi Bold');}
  }
}

const marks=[
  ['#FFE0C2','#773B16','M6 18 18 6M7 6h11v11'],
  ['#E8E3F8','#554087','M12 2 4 5v6q0 7 8 11 8-4 8-11V5Z M8.5 11.5l2.5 2.5 4.5-5'],
  ['#D6F1E3','#205A47','M4 12l5 5L20 6']
];

export async function makeDemo(page:PageNode, current:()=>boolean) {
  const available=()=>current() && page.id===figma.currentPage.id && !page.selection.length && !page.children.length;
  if (!available()) return;
  const [regular,bold]=await fonts();
  if (!available()) return;
  const nodes:SceneNode[]=[], roots:FrameNode[]=[];
  function box(parent:FrameNode|null,name:string,x:number,y:number,w:number,h:number,bg:string|Paint[],r=0) {
    const f=figma.createFrame();
    nodes.push(f);
    if (parent) parent.appendChild(f);
    f.name=name; f.resize(w,h); f.x=x; f.y=y; f.cornerRadius=r;
    f.fills=typeof bg==='string'?paint(bg):bg;
    return f;
  }
  function icon(parent:FrameNode,name:string,svg:string,x:number,y:number,size:number){
    const vector=figma.createNodeFromSvg(svg);
    nodes.push(vector);
    parent.appendChild(vector);
    vector.rescale(size/vector.width);
    vector.name=name; vector.x=x; vector.y=y;
  }
  function text(parent:FrameNode,name:string,value:string,x:number,cy:number,width:number,
                size:number,color:string,weight=regular,align:'LEFT'|'RIGHT'|'CENTER'='LEFT') {
    const t=figma.createText();
    nodes.push(t);
    parent.appendChild(t);
    t.fontName=weight; t.fontSize=size;
    const line=Math.ceil(size*1.35);
    t.lineHeight={unit:'PIXELS',value:line};
    t.letterSpacing={unit:'PERCENT',value:size>=20?-3.5:-1};
    t.characters=value; t.name=name;
    t.resize(width,line); t.textAutoResize='HEIGHT';
    t.textAlignHorizontal=align;
    t.x=x; t.y=Math.round(cy-line/2); t.fills=paint(color);
  }
  try {
    screens.forEach((s,i)=>{
      const root=box(null,'0'+(i+1)+' · '+s.name,120+i*438,120,390,590,paper,30);
      roots.push(root);
      root.clipsContent=true;
      const wash=box(root,'Градиент',0,0,390,224,[
        gradient([stop(0,'#DEDFEE'),stop(.53,'#FFE2C6'),stop(1,'#EDB6B9')])
      ]);
      box(wash,'Переход к фону',0,0,390,224,[gradient([stop(0,paper,0),stop(1,paper)],true)]);
      icon(root,'Знак',__LOGO_SVG__,20,20,30);
      text(root,'Название','Ирис',58,35,100,20,ink,bold);
      text(root,'Этап','Шаг '+(i+1)+' из 3',197,35,95,13,ink,regular,'RIGHT');
      for(let k=0;k<3;k++){
        box(root,'Шаг '+(k+1),304+k*23,33,19,4,k<=i?ink:[{...paint('#FFFFFF')[0],opacity:.78}],2);
      }
      text(root,'Заголовок',s.title,20,94,350,26,ink,bold);

      const hero=box(root,'Сумма',16,132,358,136,[gradient([stop(0,'#FFFFFF'),stop(1,'#FFFAF6')])],22);
      hero.effects=shadow();
      const [bg,stroke,path]=marks[i];
      const badge=box(hero,'Статус',306,18,32,32,bg,16);
      icon(badge,s.name,'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="'+path+'" stroke="'+stroke+'" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',7,7,18);
      const [caption,amount]=s.rows[0];
      text(hero,'Подпись',caption,20,34,270,15,muted,bold);
      text(hero,caption,formatMoney(amount),20,85,318,40,ink,bold);

      const list=box(root,'Детали перевода',16,280,358,186,'#FFFFFF',22);
      list.effects=shadow();
      s.rows.slice(1).forEach(([label,value],j)=>{
        const row=box(list,label,0,j*62,358,62,[]);
        text(row,'Подпись',label,20,31,162,14,muted);
        text(row,label,formatMoney(value),188,31,150,16,ink,bold,'RIGHT');
        if(j<2) box(row,'Разделитель',20,61,318,1,'#EFECE9');
      });
      const cta=box(root,'Действие',16,510,358,56,[gradient([stop(0,'#383437'),stop(1,'#242325')])],28);
      cta.effects=shadow(true);
      text(cta,'Кнопка',s.action,20,28,318,16,'#FFFFFF',bold,'CENTER');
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
