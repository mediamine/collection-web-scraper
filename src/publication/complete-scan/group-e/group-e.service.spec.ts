import { createMockPage, MockLocatorSpec, MockPage, role } from 'src/testing/mock-playwright';
import { createServiceModule, TEST_URL } from 'src/testing/scraper-testing';
import { GroupEService } from './group-e.service';

const NAV_TOGGLE = role('button', 'Toggle navigation menu');
const CARD_LINK = 'div[data-testid="grid-card-content"] > a';

const article = ({ href, title }: { href: string | Error; title: string | Error }): MockLocatorSpec => ({
  children: {
    [CARD_LINK]: href instanceof Error ? { rejects: { getAttribute: href } } : { getAttribute: href },
    h3: title instanceof Error ? { rejects: { innerText: title } } : { innerText: title }
  }
});

describe('GroupEService', () => {
  let service: GroupEService;
  let logger: Awaited<ReturnType<typeof createServiceModule>>['logger'];
  let page: MockPage;

  beforeEach(async () => {
    ({ service, logger } = await createServiceModule(GroupEService));
    page = createMockPage();
  });

  it('is scraped anonymously, so authenticate and logout do nothing', async () => {
    await expect(service.authenticate({ page })).resolves.toBeUndefined();
    await expect(service.logout({ page })).resolves.toBeUndefined();

    // No login form, account dropdown or reload is touched
    expect(page.getByRole).not.toHaveBeenCalled();
    expect(page.getByTestId).not.toHaveBeenCalled();
    expect(page.locator).not.toHaveBeenCalled();
    expect(page.reload).not.toHaveBeenCalled();
  });

  describe('getLinks', () => {
    it('opens the section from the navigation menu and reads every article box on it', async () => {
      page = createMockPage({
        'div[data-testid="box-container"] article': {
          all: [article({ href: '/politics/one', title: 'One' }), article({ href: '/politics/two', title: 'Two' })]
        }
      });

      const links = await service.getLinks({ page, url: TEST_URL }, 'Politics');

      expect(page.locatorFor(NAV_TOGGLE).click).toHaveBeenCalled();
      expect(page.locatorFor(role('link', 'Politics')).click).toHaveBeenCalled();
      expect(page.locatorFor('div[data-testid="box-container"]').waitFor).toHaveBeenCalled();
      expect(links).toEqual([
        { link: `${TEST_URL}/politics/one`, title: 'One', description: '' },
        { link: `${TEST_URL}/politics/two`, title: 'Two', description: '' }
      ]);
    });

    it('keeps an article whose link cannot be read, logging the failure', async () => {
      page = createMockPage({
        'div[data-testid="box-container"] article': { all: [article({ href: new Error('detached'), title: 'One' })] }
      });

      await expect(service.getLinks({ page, url: TEST_URL }, 'Politics')).resolves.toEqual([
        { link: TEST_URL, title: 'One', description: '' }
      ]);
      expect(logger.error).toHaveBeenCalledWith('Unable to resolve article link');
    });

    it('keeps an article whose title cannot be read, logging the failure', async () => {
      page = createMockPage({
        'div[data-testid="box-container"] article': { all: [article({ href: '/politics/one', title: new Error('detached') })] }
      });

      await expect(service.getLinks({ page, url: TEST_URL }, 'Politics')).resolves.toEqual([
        { link: `${TEST_URL}/politics/one`, title: '', description: '' }
      ]);
      expect(logger.error).toHaveBeenCalledWith('Unable to resolve article title');
    });
  });

  describe('scanHome', () => {
    it('visits no sections itself, leaving that to each publication', async () => {
      await expect(service.scanHome({ page, url: TEST_URL })).resolves.toEqual([]);
    });
  });

  describe('scanArticle', () => {
    it('joins the paragraphs of every article body layout', async () => {
      page = createMockPage({
        'div.text-block > p': { allTextContents: ['First. '] },
        'div.text-block > div.paywall > p': { allTextContents: ['Second. '] },
        'div[data-testid="body-paragraph"] > p': { allTextContents: ['Third.'] }
      });

      await expect(service.scanArticle({ page, url: `${TEST_URL}/politics/one` })).resolves.toEqual({ text: 'First. Second. Third.' });
      expect(page.goto).toHaveBeenCalledWith(`${TEST_URL}/politics/one`, { timeout: 60000 });
      expect(page.locatorFor('section.page-content').waitFor).toHaveBeenCalled();
    });

    // DECISION (see "Text hidden in the DOM" in CLAUDE.md): with no login, a paywalled article still holds every
    // paragraph in the DOM and hides all but the first few with display:none. For now the scrape stores whatever
    // text is in the DOM, hidden or not. If only what a reader sees is confirmed as the requirement, switch the
    // selectors to `:visible` and invert this test.
    it('reads the unfiltered paragraphs, so text a paywall hides in the DOM is stored too', async () => {
      page = createMockPage({
        'div[data-testid="body-paragraph"] > p': { allTextContents: ['Teaser. ', 'Hidden premium paragraph.'] }
      });

      await expect(service.scanArticle({ page, url: `${TEST_URL}/politics/one` })).resolves.toEqual({
        text: 'Teaser. Hidden premium paragraph.'
      });
      expect(page.locator).not.toHaveBeenCalledWith('div.text-block > p:visible');
      expect(page.locator).not.toHaveBeenCalledWith('div.text-block > div.paywall > p:visible');
      expect(page.locator).not.toHaveBeenCalledWith('div[data-testid="body-paragraph"] > p:visible');
    });
  });
});
