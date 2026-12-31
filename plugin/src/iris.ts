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

export const marks=[
  ['#FFE0C2','#773B16','M6 18 18 6M7 6h11v11'],
  ['#E8E3F8','#554087','M12 2 4 5v6q0 7 8 11 8-4 8-11V5Z M8.5 11.5l2.5 2.5 4.5-5'],
  ['#D6F1E3','#205A47','M4 12l5 5L20 6']
] as const;
