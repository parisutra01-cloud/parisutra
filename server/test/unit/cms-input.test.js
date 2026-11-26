// Pure unit tests for CMS allow-lists and URL rules (QA-10). No database / app.js / providers.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedCmsLink,
  isAllowedCmsImageUrl,
  isAllowedHomepageSectionKey,
  parseAnnouncementInput,
  parseBannerInput,
  parseBlogInput,
  parseFaqInput,
  parseHomepageSectionInput,
  HOMEPAGE_SECTION_KEYS,
} from '../../src/utils/cmsInput.js';
import { parseBannerUpdate } from '../../src/utils/bannerUpdate.js';

const ID = '64b7f0c2a1b2c3d4e5f60718';

describe('CMS URL allow rules', () => {
  test('CMS-URL-01 relative paths and https links are allowed; javascript/data are not', () => {
    assert.equal(isAllowedCmsLink('/'), true);
    assert.equal(isAllowedCmsLink('/category/laces'), true);
    assert.equal(isAllowedCmsLink('https://parisutra.com/shop'), true);
    assert.equal(isAllowedCmsLink('javascript:alert(1)'), false);
    assert.equal(isAllowedCmsLink('JAVASCRIPT:alert(1)'), false);
    assert.equal(isAllowedCmsLink('data:text/html,hi'), false);
    assert.equal(isAllowedCmsLink('http://example.com'), false);
    assert.equal(isAllowedCmsLink('//evil.example/x'), false);
  });

  test('CMS-URL-02 image URLs accept /images/ and https only', () => {
    assert.equal(isAllowedCmsImageUrl('/images/product-1.jpg'), true);
    assert.equal(isAllowedCmsImageUrl('https://res.cloudinary.com/demo/image/upload/a.jpg'), true);
    assert.equal(isAllowedCmsImageUrl('javascript:alert(1)'), false);
    assert.equal(isAllowedCmsImageUrl('/etc/passwd'), false);
  });
});

describe('parseBannerInput', () => {
  test('CMS-B-01 create requires title and imageUrl; strips server-managed and unknown fields', () => {
    const { data, errors } = parseBannerInput({
      title: 'Hero',
      imageUrl: '/images/product-1.jpg',
      ctaLink: '/new-arrivals',
      status: 'published',
      placement: 'homepage-hero',
      _id: ID,
      __v: 9,
      createdAt: '2000-01-01',
      hack: 'nope',
    });
    assert.deepEqual(errors, {});
    assert.equal(data.title, 'Hero');
    assert.equal(data.imageUrl, '/images/product-1.jpg');
    assert.equal(data.ctaLink, '/new-arrivals');
    assert.equal('hack' in data, false);
    assert.equal('_id' in data, false);
    assert.equal('createdAt' in data, false);
  });

  test('CMS-B-02 empty title/imageUrl and bad enums are rejected on update', () => {
    assert.ok(parseBannerInput({ title: '' }, { partial: true }).errors.title);
    assert.ok(parseBannerInput({ imageUrl: '' }, { partial: true }).errors.imageUrl);
    assert.ok(parseBannerInput({ placement: 'not-a-placement' }, { partial: true }).errors.placement);
    assert.ok(parseBannerInput({ status: 'bogus' }, { partial: true }).errors.status);
  });

  test('CMS-B-03 javascript: ctaLink is rejected (SEC-M)', () => {
    const { errors } = parseBannerInput({
      title: 'XSS',
      imageUrl: '/images/x.jpg',
      ctaLink: 'javascript:alert(1)',
    });
    assert.match(errors.ctaLink, /https|path/i);
  });
});

describe('parseAnnouncementInput / FAQ / blog', () => {
  test('CMS-A-01 empty announcement text rejected; createdAt ignored', () => {
    assert.ok(parseAnnouncementInput({ text: '' }, { partial: true }).errors.text);
    const { data, errors } = parseAnnouncementInput({ text: 'Sale', status: 'published', createdAt: '2001-01-01', __v: 3 });
    assert.deepEqual(errors, {});
    assert.equal(data.text, 'Sale');
    assert.equal('createdAt' in data, false);
  });

  test('CMS-F-01 FAQ create needs question and answer; bad status rejected', () => {
    assert.ok(parseFaqInput({}).errors.question);
    assert.ok(parseFaqInput({ question: 'Q?', answer: 'A', status: 'live' }).errors.status);
    const { data, errors } = parseFaqInput({ question: 'Q?', answer: 'A', status: 'draft' });
    assert.deepEqual(errors, {});
    assert.equal(data.question, 'Q?');
  });

  test('CMS-BL-01 blog create derives slug; client createdAt not in data', () => {
    const { data, errors } = parseBlogInput({
      title: 'Lace Care Tips',
      createdAt: '2000-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
      __v: 2,
    });
    assert.deepEqual(errors, {});
    assert.equal(data.slug, 'lace-care-tips');
    assert.equal('createdAt' in data, false);
    assert.equal('__v' in data, false);
  });
});

describe('homepage section keys', () => {
  test('CMS-H-01 only the three enum keys are allowed', () => {
    for (const key of HOMEPAGE_SECTION_KEYS) assert.equal(isAllowedHomepageSectionKey(key), true);
    assert.equal(isAllowedHomepageSectionKey('not-a-key'), false);
    assert.equal(isAllowedHomepageSectionKey(''), false);
  });

  test('CMS-H-02 section body drops key/_id/createdAt; rejects javascript ctaLink', () => {
    const { data, errors } = parseHomepageSectionInput({
      key: 'hacked',
      _id: ID,
      createdAt: '2000-01-01',
      title: 'Story',
      ctaLink: 'javascript:alert(1)',
    });
    assert.equal('key' in data, false);
    assert.equal('_id' in data, false);
    assert.equal('createdAt' in data, false);
    assert.equal(data.title, 'Story');
    assert.ok(errors.ctaLink);
  });
});

describe('QA-01 banner update still strips identity after QA-10 allow-list', () => {
  test('CMS-BANU-01 versioned update keeps concurrency fields out of $set and drops unknowns', () => {
    const { expectedVersion, update } = parseBannerUpdate(ID, {
      _id: ID,
      __v: 2,
      createdAt: '2000-01-01',
      title: 'T',
      status: 'published',
      rating: 5,
    });
    assert.equal(expectedVersion, 2);
    assert.deepEqual(update, { title: 'T', status: 'published' });
  });

  test('CMS-BANU-02 $ operators still refused', () => {
    assert.throws(() => parseBannerUpdate(ID, { __v: 0, $inc: { __v: 99 } }), (err) => err.code === 'INVALID_FIELD');
  });
});
