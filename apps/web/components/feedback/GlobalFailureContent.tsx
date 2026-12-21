"use client";
import { ProovraSystemState } from './ProovraSystemState';
import { GLOBAL_FAILURE_COPY } from '../../lib/customer-boundary-copy';
/** The global boundary and local acceptance surface render the same recovery controls. */
export function GlobalFailureContent({locale,supportReference,reset,context="public"}:{context?:"public";locale:'en'|'de';supportReference?:string;reset:()=>void}){
  const copy=GLOBAL_FAILURE_COPY[locale];
  return <ProovraSystemState kind="server-error" context={context} testId="global-error" minHeight="100vh" title={copy.title} message={copy.message} supportReference={supportReference}
    actions={[{label:copy.retry,onClick:()=>reset(),variant:'primary'},{label:copy.home,href:'/',variant:'secondary'},{label:copy.support,href:'/support',variant:'text'}]}/>;
}
