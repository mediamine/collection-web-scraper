import { createMockPage, MockLocatorSpec, MockPage, role } from 'src/testing/mock-playwright';
import { createServiceModule, TEST_URL } from 'src/testing/scraper-testing';
import { GroupAService } from './group-a.service';

const card = (href: string, title: string, description: string): MockLocatorSpec => ({
  children: {
    a: { getAttribute: href },
    'ion-card-title': { innerText: title },
    'ion-card-content > .sf-desc': { innerText: description }
  }
});

describe('GroupAService', () => {
  let service: GroupAService;
  let page: MockPage;

  beforeEach(async () => {
    ({ service } = await createServiceModule(GroupAService));
    page = createMockPage();
  });

  it('is scraped anonymously, so authenticate and logout do nothing', async () => {
    await expect(service.authenticate({ page })).resolves.toBeUndefined();
    await expect(service.logout({ page })).resolves.toBeUndefined();

    // No login dialog, account menu or reload is touched
    expect(page.getByRole).not.toHaveBeenCalled();
    expect(page.getByLabel).not.toHaveBeenCalled();
    expect(page.locator).not.toHaveBeenCalled();
    expect(page.reload).not.toHaveBeenCalled();
  });

  describe('getLinks', () => {
    it('opens the section from the masthead menu and reads every story card on it', async () => {
      page = createMockPage({
        'div.story-list-medium-container ion-card': { all: [card('/politics/one', 'One', 'First story')] },
        'div.list-stories-frame > div.stories-block ion-card': {
          all: [card('/politics/two', 'Two', 'Second story'), card('/politics/three', 'Three', 'Third story')]
        }
      });

      const links = await service.getLinks({ page, url: TEST_URL }, 'Politics');

      expect(page.locatorFor('#mastheads_menu').click).toHaveBeenCalled();
      expect(page.getByRole).toHaveBeenCalledWith('link', { name: 'Politics', exact: true });
      expect(page.locatorFor(role('link', 'Politics')).click).toHaveBeenCalled();
      expect(page.locatorFor('div.story-list-medium-container').waitFor).toHaveBeenCalled();
      expect(page.locatorFor('div.list-stories-frame > div.stories-block').waitFor).toHaveBeenCalled();
      expect(links).toEqual([
        { link: `${TEST_URL}/politics/one`, title: 'One', description: 'First story' },
        { link: `${TEST_URL}/politics/two`, title: 'Two', description: 'Second story' },
        { link: `${TEST_URL}/politics/three`, title: 'Three', description: 'Third story' }
      ]);
    });

    it('returns no links for a section without story cards', async () => {
      await expect(service.getLinks({ page, url: TEST_URL }, 'Politics')).resolves.toEqual([]);
    });

    it('propagates a section that is missing from the menu', async () => {
      page = createMockPage({ [role('link', 'Politics')]: { rejects: { waitFor: new Error('Timeout 60000ms exceeded') } } });

      await expect(service.getLinks({ page, url: TEST_URL }, 'Politics')).rejects.toThrow('Timeout 60000ms exceeded');
    });
  });

  describe('scanHome', () => {
    it('visits no sections itself, leaving that to each publication', async () => {
      await expect(service.scanHome({ page, url: TEST_URL })).resolves.toEqual([]);
      expect(page.locator).not.toHaveBeenCalled();
    });
  });

  describe('scanArticle', () => {
    it('joins the free and the paywalled paragraphs of the article', async () => {
      page = createMockPage({
        'div.text-block > p': { allTextContents: ['First. ', 'Second. '] },
        'div.text-block > div.paywall > p': { allTextContents: ['Third.'] }
      });

      await expect(service.scanArticle({ page, url: `${TEST_URL}/politics/one` })).resolves.toEqual({ text: 'First. Second. Third.' });
      expect(page.goto).toHaveBeenCalledWith(`${TEST_URL}/politics/one`, { timeout: 60000 });
      expect(page.locatorFor('section.page-content').waitFor).toHaveBeenCalled();
    });

    // DECISION (see "Text hidden in the DOM" in CLAUDE.md): with no login, a paywalled article still holds every
    // paragraph in the DOM and hides the premium ones with display:none. For now the scrape stores whatever text
    // is in the DOM, hidden or not. If only what a reader sees is confirmed as the requirement, switch the
    // selectors to `:visible` and invert this test.
    it('reads the unfiltered paragraphs, so text a paywall hides in the DOM is stored too', async () => {
      page = createMockPage({ 'div.text-block > p': { allTextContents: ['Teaser. ', 'Hidden premium paragraph.'] } });

      await expect(service.scanArticle({ page, url: `${TEST_URL}/politics/one` })).resolves.toEqual({
        text: 'Teaser. Hidden premium paragraph.'
      });
      expect(page.locator).not.toHaveBeenCalledWith('div.text-block > p:visible');
      expect(page.locator).not.toHaveBeenCalledWith('div.text-block > div.paywall > p:visible');
    });

    it('propagates an article page that never renders', async () => {
      page = createMockPage({ 'section.page-content': { rejects: { waitFor: new Error('Timeout 60000ms exceeded') } } });

      await expect(service.scanArticle({ page, url: `${TEST_URL}/politics/one` })).rejects.toThrow('Timeout 60000ms exceeded');
    });
  });
});
