import {SECTOR_MESSAGES} from "./messages";
const exact=new Map<string,string>(SECTOR_MESSAGES.map(row=>[row.en,row.de]));
export function sectorText<T>(value:T,locale:string):T{
 if(locale!=="de"||typeof value!=="string")return value;
 const normalized=value.replace(/\s+/g," ").trim(),translated=exact.get(normalized);
 if(translated===undefined)return value;
 return ((value.match(/^\s*/)?.[0]??"")+translated+(value.match(/\s*$/)?.[0]??"")) as T;
}
