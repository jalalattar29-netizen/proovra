import React from 'react';
import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import {render,cleanup,screen,fireEvent,waitFor} from '@testing-library/react';
const state=vi.hoisted(()=>({locale:'de',savedLocale:'en',fail:false,request:vi.fn(),updateUser:vi.fn(),setLocale:vi.fn(),refresh:vi.fn(),toast:vi.fn()}));
vi.mock('../../lib/business-copy/use-business-copy',()=>({useBusinessCopy:()=>({locale:state.locale,text:(v:unknown)=>v})}));
vi.mock('../../app/providers',()=>({useLocale:()=>({locale:state.locale,setLocale:state.setLocale}),useAuth:()=>({user:{id:'user-1',provider:'email',locale:state.savedLocale,timezone:'Europe/Berlin'},updateUser:state.updateUser})}));
vi.mock('../../components/ui',()=>({useToast:()=>({addToast:state.toast})}));
vi.mock('../../lib/platform-context',()=>({usePlatformContext:()=>({refresh:state.refresh})}));
vi.mock('../../lib/api',()=>({apiFetch:(...args:unknown[])=>{state.request(...args);return state.fail?Promise.reject(new Error('Unavailable')):Promise.resolve({user:{id:'user-1',provider:'email',locale:'de',timezone:'Europe/Berlin'}});}}));
import {PreferencesSection} from '../../app/(app)/settings/_sections/PreferencesSection';
afterEach(cleanup);beforeEach(()=>{state.locale='de';state.savedLocale='en';state.fail=false;vi.clearAllMocks();});
describe('saved account language for notification emails',()=>{
 it('allows saving German when the browser is already German but the saved account is English',async()=>{const view=render(<PreferencesSection/>);const save=view.container.querySelector<HTMLButtonElement>('[data-cc-preferences-save]')!;expect(save.disabled).toBe(false);expect(screen.getByText('Die gespeicherte Kontosprache wird für unterstützte E-Mail-Benachrichtigungen verwendet.')).toBeTruthy();fireEvent.click(save);await waitFor(()=>expect(state.request).toHaveBeenCalledTimes(1));expect(state.request.mock.calls[0]![0]).toBe('/v1/users/me');expect(JSON.parse(state.request.mock.calls[0]![1].body)).toEqual({locale:'de',timezone:'Europe/Berlin'});await waitFor(()=>expect(state.updateUser).toHaveBeenCalledTimes(1));expect(state.setLocale).toHaveBeenCalledWith('de');});
 it('keeps unchanged account preferences disabled',()=>{state.savedLocale='de';const view=render(<PreferencesSection/>);expect(view.container.querySelector<HTMLButtonElement>('[data-cc-preferences-save]')!.disabled).toBe(true);expect(state.request).not.toHaveBeenCalled();});
 it('reports a failed save without claiming a profile change',async()=>{state.fail=true;const view=render(<PreferencesSection/>);fireEvent.click(view.container.querySelector('[data-cc-preferences-save]')!);await screen.findByRole('alert');expect(state.updateUser).not.toHaveBeenCalled();expect(state.setLocale).not.toHaveBeenCalled();expect(state.toast).not.toHaveBeenCalled();});
});
