// Sliding puzzle: board[position] = tile number, the last number is the gap.
export const solved=(n:number)=>Array.from({length:n*n},(_,i)=>i);
export const isSolved=(board:number[])=>board.every((tile,i)=>tile===i);
// Slide every tile between `at` and the gap when they share a row or column.
export function slide(board:number[],n:number,at:number){
  let gap=board.indexOf(n*n-1);
  const sameRow=Math.floor(at/n)===Math.floor(gap/n);
  if(at===gap||(!sameRow&&at%n!==gap%n)) return false;
  const step=(sameRow?1:n)*Math.sign(at-gap);
  for(;gap!==at;gap+=step) [board[gap],board[gap+step]]=[board[gap+step],board[gap]];
  return true;
}
// Shuffling with legal moves keeps every board solvable.
export function shuffle(n:number,random=Math.random){
  const board=solved(n);
  let last=-1;
  for(let i=0;i<n*n*20||isSolved(board);i++){
    const gap=board.indexOf(n*n-1);
    const next=[gap-n,gap+n,gap%n?gap-1:-1,gap%n<n-1?gap+1:-1].filter(p=>p>=0&&p<n*n&&p!==last);
    last=gap;
    slide(board,n,next[Math.floor(random()*next.length)]);
  }
  return board;
}
