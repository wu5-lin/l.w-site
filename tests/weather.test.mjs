import test from 'node:test';
import assert from 'node:assert/strict';
import {observation, place, lifetime, refreshInterval, weatherGreeting} from '../src/lib/weather.ts';

// Public city samples from Open-Meteo /v1/forecast, 2026-12-22. No visitor data.
const time=1797950700;
const now=time*1000;
const readings=[
  ['Bergen',53,7.3,'rain',1,'带伞'],
  ['Singapore',95,24.1,'rain',2,'雷雨'],
  ['Anchorage',71,-8.5,'snow',1,'下雪'],
  ['乌鲁木齐',73,-10.2,'snow',2,'下雪'],
  ['北京',0,-3.8,'clear',1,'保暖'],
];

test('WMO conditions, intensity and greeting agree with current weather',()=>{
  for(const [name,weather_code,temperature_2m,sky,level,hint] of readings){
    const actual=observation({time,weather_code,temperature_2m},name,now);
    assert.equal(actual.sky,sky);
    assert.equal(actual.level,level);
    assert.equal(actual.temperature,temperature_2m);
    assert.ok(weatherGreeting(actual,8).includes(hint));
    assert.ok(weatherGreeting(actual,23).startsWith('夜深了'));
  }
});

test('Do not infer conditions from missing, malformed or expired data',()=>{
  const data={time,weather_code:0,temperature_2m:-3.8};
  for(const fields of [undefined,{}, {...data,temperature_2m:null},{...data,weather_code:null},
      {...data,weather_code:-1},{...data,time:NaN}]){
    assert.equal(observation(fields,'北京',now),undefined);
  }
  assert.equal(observation(data,'北京',now+lifetime),undefined);
  assert.equal(observation(data,'北京',now-lifetime),undefined);
  const slowDevice=now-refreshInterval-1;
  assert.equal(observation(data,'北京',slowDevice).expires,slowDevice+lifetime);
  assert.equal(observation(data,'北京',now+refreshInterval).expires,now+lifetime);
});

test('Coordinates are rounded before lookup and omitted from the weather snapshot',()=>{
  const location=place(39.9075,116.39723);
  assert.deepEqual(location,{latitude:39.9,longitude:116.4,name:'当前位置'});
  assert.throws(()=>place(NaN,NaN));
  const current=observation({time,weather_code:0,temperature_2m:-3.8,...location},location.name,now);
  assert.ok(!('latitude' in current||'longitude' in current));
});
