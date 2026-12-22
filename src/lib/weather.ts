// Open-Meteo current.weather_code, https://open-meteo.com/en/docs
type Sky = 'clear' | 'cloud' | 'fog' | 'rain' | 'snow';
const codes = new Map<number, [string, Sky, number]>();
function add(sky:Sky, group:[number,string,number?][]){
  for(const [code, label, level=1] of group) codes.set(code,[label,sky,level]);
}
add('clear',[[0,'晴'],[1,'晴间多云']]);
add('cloud',[[2,'多云'],[3,'阴']]);
add('fog',[[45,'雾'],[48,'雾凇']]);
add('rain',[
  [51,'毛毛雨'],[53,'细雨'],[55,'细雨',2],[56,'冻毛雨'],[57,'冻毛雨',2],
  [61,'小雨'],[63,'中雨',2],[65,'大雨',3],[66,'冻雨'],[67,'冻雨',3],
  [80,'阵雨'],[81,'阵雨',2],[82,'强阵雨',3],[95,'雷雨',2],[96,'雷雨冰雹',3],[99,'雷雨冰雹',3],
]);
add('snow',[[71,'小雪'],[73,'中雪',2],[75,'大雪',3],[77,'雪粒'],[85,'阵雪'],[86,'强阵雪',3]]);

export type Place={latitude:number;longitude:number;name:string};
export const lifetime=30*60_000;
export const refreshInterval=15*60_000;

// Round before constructing any URL. Neither coordinates nor the raw API reply go to storage.
export function place(latitude:number,longitude:number,name='当前位置'):Place{
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)
    throw Error('Invalid coordinates');
  return {latitude:Number(latitude.toFixed(1)),longitude:Number(longitude.toFixed(1)),name};
}

type Reading={time:number;temperature_2m:number;weather_code:number};
export function observation(data:Reading,name:string,now=Date.now()){
  const info=codes.get(data?.weather_code);
  if(!info||!Number.isFinite(data.temperature_2m)||!Number.isInteger(data.time))return;
  const time=data.time*1000;
  // The model clock and the visitor's device clock can differ by more than a
  // single update interval. Cap validity by both observation time and receipt time.
  if(Math.abs(now-time)>=lifetime)return;
  const [label,sky,level]=info;
  return {name,time,temperature:data.temperature_2m,code:data.weather_code,label,sky,level,
    expires:Math.min(now+lifetime,time+lifetime)};
}
export type Weather=NonNullable<ReturnType<typeof observation>>;

export function weatherGreeting(weather:Weather,hour:number){
  const hello=hour>=23||hour<5?'夜深了':hour<11?'早上好':hour<14?'中午好':hour<18?'下午好':'晚上好';
  const {sky,temperature,code}=weather;
  let words;
  if(sky==='snow')words='下雪了，出门慢些走。';
  else if(sky==='rain')words=code>=95?'有雷雨，等雨停再出发吧。':'下雨了，出门记得带伞。';
  else if(sky==='fog')words='窗外有雾，路上慢一点。';
  else if(temperature<=5)words='天冷，注意保暖。';
  else if(temperature>=30)words='天热，记得补水。';
  else if(hour>=23||hour<5)words='忙完就早点休息吧。';
  else if(sky==='clear')words=hour<6||hour>=19?'今晚天晴，抬头看看星星吧。':'天气晴好，出去走走吧。';
  else words='歇一会儿，看看远处吧。';
  return hello+'。'+words;
}
