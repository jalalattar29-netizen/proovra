import React from 'react';
import {describe,it,expect,vi,afterEach} from 'vitest';
import {render,cleanup,screen,fireEvent,waitFor} from '@testing-library/react';
import {getLegalDocument} from '@proovra/shared/legal';
import {dict,type Locale} from '@proovra/shared/i18n';
import {LocaleContext} from '../../lib/locale-context';
import {GERMAN_LEGAL_INDEX} from '../../lib/legal-presentation/index.generated';
import {germanLegalPresentation} from '../../lib/legal-presentation/server';
import {CanonicalLegalTranslation} from '../../components/legal/CanonicalLegalTranslation';
import {LegalDocumentShell} from '../../components/legal/LegalDocumentShell';
import {PlatformAdminEnglishScope} from '../../lib/assurance-copy/PlatformAdminEnglishScope';
import {documentLanguage} from '../../lib/i18n-english-only';
import {renderLegalMarkdown} from '../../app/legal/legal-content';
import LegalPage from '../../app/legal/[slug]/page';
vi.mock('../../components/marketing/MarketingHeader',()=>({MarketingHeader:()=> <header>Navigation fixture</header>}));
vi.mock('../../components/marketing/EnterpriseFooter',()=>({EnterpriseFooter:()=> <footer>Footer fixture</footer>}));
vi.mock('../../components/analytics/PublicPageView',()=>({default:()=>null}));
// The server page reads request headers; component tests supply that request context explicitly.
vi.mock('next/headers',()=>({headers:async()=>new Headers()}));
function Frame({children,locale='de'}:{children:React.ReactNode;locale?:Locale}){return <LocaleContext.Provider value={{locale,mode:'manual',isRTL:false,setLocale:vi.fn(),setLocaleMode:vi.fn(),t:key=>dict[locale][key]||dict.en[key]}}>{children}</LocaleContext.Provider>}
afterEach(cleanup);
describe('current source-bound German legal documents',()=>{
 it.each(Object.keys(GERMAN_LEGAL_INDEX))('renders the complete %s document in German and preserves the exact English reader',async slug=>{
  const source=getLegalDocument(slug)!;const translated=germanLegalPresentation(slug,source.content)!;expect(translated).toBeTruthy();expect(translated.lastUpdated).toBe(source.lastUpdated);
  const page=await LegalPage({params:Promise.resolve({slug})});const view=render(<Frame>{page}</Frame>);
  const body=view.container.querySelector('[data-legal-selected-language]')!;expect(body.getAttribute('lang')).toBe('de');
  const headings=[...body.querySelectorAll('h2')].map(e=>e.textContent);const expected=translated.markdown.split('\n').filter(l=>l.startsWith('## ')).map(l=>l.slice(3));expect(headings).toEqual(expected);
  expect(body.querySelectorAll('li').length).toBe((translated.markdown.match(/^- |^\d+\. /gm)||[]).length);
  expect(view.container.querySelector('[data-legal-hero-title]')?.textContent).toBe(translated.presentation.title);
  fireEvent.click(screen.getByRole('button',{name:'English (original)'}));expect(body.getAttribute('lang')).toBe('en');
  expect([...body.querySelectorAll('h2')].map(e=>e.textContent)).toEqual(source.content.split('\n').filter(l=>l.startsWith('## ')).map(l=>l.slice(3)));
  const original=render(<div data-baseline>{renderLegalMarkdown(source.content)}</div>);expect(body.textContent).toBe(original.container.textContent);
 });

 it.each(Object.keys(GERMAN_LEGAL_INDEX))('retains the internal enhanced %s structure across languages',slug=>{const doc=getLegalDocument(slug)!,t=germanLegalPresentation(slug,doc.content)!;const a=render(<div>{renderLegalMarkdown(doc.content,{enhance:true})}</div>),b=render(<div>{renderLegalMarkdown(t.markdown,{enhance:true})}</div>);expect(b.container.querySelectorAll('h2').length).toBe(a.container.querySelectorAll('h2').length);expect(b.container.querySelectorAll('li,[data-legal-chip-row] > span').length).toBe(a.container.querySelectorAll('li,[data-legal-chip-row] > span').length);});
 it('refuses a translation if even one source byte changes',()=>{const doc=getLegalDocument('security')!;expect(germanLegalPresentation('security',doc.content+' ')).toBeNull();expect(germanLegalPresentation('privacy',getLegalDocument('privacy')!.content+' ')).toBeNull();expect(germanLegalPresentation('__proto__','')).toBeNull();});
 it('labels an unavailable current translation and keeps the original English visible',()=>{const view=render(<Frame><CanonicalLegalTranslation slug="unavailable-current-policy" original={<h2>English current policy</h2>}/></Frame>);expect(screen.getByText('English current policy')).toBeTruthy();expect(view.container.querySelector('[data-legal-english-fallback]')).toBeTruthy();expect(screen.queryByRole('button',{name:'Deutsch'})).toBeNull();expect(view.container.querySelector('[data-legal-selected-language]')?.getAttribute('lang')).toBe('en');});
 it('keeps German legal availability explicit rather than marking all legal pages translated',()=>{for(const slug of Object.keys(GERMAN_LEGAL_INDEX))expect(documentLanguage('de','/legal/'+slug).lang).toBe('de');expect(documentLanguage('de','/legal/unavailable-current-policy').lang).toBe('en');expect(documentLanguage('en','/legal/security').lang).toBe('en');});
 it('does not translate shared article controls in platform-owner English scope',()=>{const view=render(<Frame><PlatformAdminEnglishScope><CanonicalLegalTranslation slug="security" lastUpdated="2026-10-15" original={<p>English source</p>} german={<p>Deutscher Text</p>}/></PlatformAdminEnglishScope></Frame>);expect(view.container.querySelector('[data-legal-selected-language]')?.getAttribute('lang')).toBe('en');expect(view.container.textContent).toContain('English source');});
 it('refreshes the real internal table of contents when the article language changes',async()=>{const doc=getLegalDocument('security')!,t=germanLegalPresentation('security',doc.content)!;const view=render(<Frame><LegalDocumentShell label="Security" title="Security" summary="Summary" meta="Meta" scope="ACCOUNT" germanPresentation={t.presentation}><CanonicalLegalTranslation slug="security" lastUpdated={t.lastUpdated} original={renderLegalMarkdown(doc.content)} german={renderLegalMarkdown(t.markdown)}/></LegalDocumentShell></Frame>);await waitFor(()=>expect(view.container.querySelector('article h2')?.id).toBeTruthy());const old=view.container.querySelector('article h2')?.textContent;fireEvent.click(screen.getByRole('button',{name:'English (original)'}));await waitFor(()=>expect(view.container.querySelector('article h2')?.textContent).not.toBe(old));await waitFor(()=>expect(view.container.querySelector('article h2')?.id).toBeTruthy());expect(view.container.querySelector('[data-legal-document-title]')?.textContent).toBe(t.presentation.title);});
});
