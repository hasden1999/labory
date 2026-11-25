import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  normalizeSupervisorsList,
  resolveLabSupervisors,
  formatSupervisorsInline,
  hasConfiguredSupervisor,
} from '../../apps/web/src/lib/supervisors';
import { renderPrintHeader, HEADER_STYLE_TO_TEMPLATE_MAP } from '../../apps/web/src/app/api/samples/[id]/print/PrintHeader';

describe('Multi-Supervisor Helpers', () => {
  it('normalizes supervisor entries and drops completely empty rows', () => {
    const cleaned = normalizeSupervisorsList([
      { name: '  د. أحمد الرضا  ', title: '  استشاري التحليلات  ' },
      { name: '   ', title: '  ' },
      null,
      { name: 'د. سارة علي', title: '' },
      { name: '', title: 'أخصائية الأحياء المجهرية' },
    ]);

    assert.deepStrictEqual(cleaned, [
      { name: 'د. أحمد الرضا', title: 'استشاري التحليلات' },
      { name: 'د. سارة علي', title: '' },
      { name: '', title: 'أخصائية الأحياء المجهرية' },
    ]);
  });

  it('resolves multi-supervisors array first and falls back to legacy doctorName/doctorTitle', () => {
    const multi = resolveLabSupervisors({
      doctorName: 'د. قديم',
      doctorTitle: 'اختصاص قديم',
      supervisors: [
        { name: 'د. أحمد الرضا', title: 'استشاري التحليلات المرضية' },
        { name: 'د. سارة محمد', title: 'أخصائية الأحياء المجهرية' },
      ],
    });
    assert.strictEqual(multi.length, 2);
    assert.strictEqual(multi[1].name, 'د. سارة محمد');

    const legacy = resolveLabSupervisors({
      doctorName: 'د. مصطفى العلي',
      doctorTitle: 'أخصائي كيمياء سريرية',
      supervisors: [],
    });
    assert.deepStrictEqual(legacy, [
      { name: 'د. مصطفى العلي', title: 'أخصائي كيمياء سريرية' },
    ]);

    assert.deepStrictEqual(resolveLabSupervisors({ doctorName: '', doctorTitle: '' }), []);
  });

  it('formats inline summary and detects configured supervisor', () => {
    const list = [
      { name: 'د. أحمد', title: 'تحليلات مرضية' },
      { name: 'د. سارة', title: 'أحياء مجهرية' },
    ];
    assert.strictEqual(formatSupervisorsInline(list), 'د. أحمد ، د. سارة');
    assert.strictEqual(
      formatSupervisorsInline(list, true),
      'د. أحمد (تحليلات مرضية) ، د. سارة (أحياء مجهرية)'
    );
    assert.strictEqual(hasConfiguredSupervisor({ supervisors: list }), true);
    assert.strictEqual(hasConfiguredSupervisor({ doctorName: '  ', doctorTitle: 'اختصاص' }), false);
  });
});

describe('PrintHeader Multi-Supervisor Rendering', () => {
  const supervisors = [
    { name: 'د. أحمد الرضا', title: 'استشاري التحليلات المرضية والمناعة' },
    { name: 'د. سارة العبيدي', title: 'أخصائية الأحياء المجهرية والطفيليات' },
    { name: 'د. علي الخفاجي', title: 'أخصائي الكيمياء السريرية' },
  ];

  it('renders all supervisors and specialties across every digital header style', () => {
    const headerStyles = Object.keys(HEADER_STYLE_TO_TEMPLATE_MAP);
    for (const hs of headerStyles) {
      const tpl = HEADER_STYLE_TO_TEMPLATE_MAP[hs];
      const html = renderPrintHeader({
        settings: { reportTemplate: tpl, headerStyle: hs },
        safeLabName: 'Al-Ridha Medical Lab',
        safeLabSubtitle: 'Clinical Diagnostics',
        safeAddress: 'Baghdad',
        safePhone: '07701234567',
        safeDocName: supervisors[0].name,
        safeDocTitle: supervisors[0].title,
        supervisors,
        safeLicense: 'MOH-1234',
        showDoctorInfo: true,
        template: tpl,
        headerStyle: hs,
      });

      for (const sup of supervisors) {
        assert.ok(html.includes(sup.name), `Template "${hs}" (${tpl}) must include supervisor name "${sup.name}"`);
        assert.ok(html.includes(sup.title), `Template "${hs}" (${tpl}) must include supervisor specialty "${sup.title}"`);
      }
    }
  });

  it('uses 2-column grid for 4+ supervisors on A4 and vertical stack on A5', () => {
    const fourSupervisors = [
      ...supervisors,
      { name: 'د. نور كريم', title: 'أخصائية أمراض الدم' },
    ];

    const htmlA4 = renderPrintHeader({
      settings: { reportTemplate: 'CLASSIC', paperSize: 'A4' },
      safeLabName: 'Lab A4',
      safeLabSubtitle: '',
      safeAddress: '',
      safePhone: '',
      safeDocName: fourSupervisors[0].name,
      safeDocTitle: fourSupervisors[0].title,
      supervisors: fourSupervisors,
      safeLicense: '',
      showDoctorInfo: true,
      template: 'CLASSIC',
      paperSize: 'A4',
    });
    assert.ok(htmlA4.includes('grid-template-columns: repeat(2'), 'A4 with 4 supervisors should use 2-column grid');

    const htmlA5 = renderPrintHeader({
      settings: { reportTemplate: 'CLASSIC', paperSize: 'A5' },
      safeLabName: 'Lab A5',
      safeLabSubtitle: '',
      safeAddress: '',
      safePhone: '',
      safeDocName: fourSupervisors[0].name,
      safeDocTitle: fourSupervisors[0].title,
      supervisors: fourSupervisors,
      safeLicense: '',
      showDoctorInfo: true,
      template: 'CLASSIC',
      paperSize: 'A5',
    });
    assert.ok(!htmlA5.includes('grid-template-columns: repeat(2'), 'A5 should stay stacked to preserve horizontal space');
  });

  it('escapes HTML tags when resolving supervisors directly from settings', () => {
    const html = renderPrintHeader({
      settings: {
        reportTemplate: 'CLASSIC',
        supervisors: [
          { name: '<script>alert(1)</script>', title: '<b>Pathologist</b>' },
          { name: 'Dr. Safe', title: 'Microbiology' },
        ],
      },
      safeLabName: 'Safe Lab',
      safeLabSubtitle: '',
      safeAddress: '',
      safePhone: '',
      safeDocName: '',
      safeDocTitle: '',
      safeLicense: '',
      showDoctorInfo: true,
      template: 'CLASSIC',
    });

    assert.ok(!html.includes('<script>'), 'Script tags in supervisor names must be escaped');
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('Dr. Safe'));
  });

  it('hides supervisor blocks when showDoctorInfo is false', () => {
    const html = renderPrintHeader({
      settings: { reportTemplate: 'CLASSIC' },
      safeLabName: 'Lab',
      safeLabSubtitle: '',
      safeAddress: '',
      safePhone: '',
      safeDocName: supervisors[0].name,
      safeDocTitle: supervisors[0].title,
      supervisors,
      safeLicense: '',
      showDoctorInfo: false,
      template: 'CLASSIC',
    });

    assert.ok(!html.includes(supervisors[0].name), 'Supervisors must be hidden when showDoctorInfo is false');
    assert.ok(!html.includes(supervisors[1].name), 'Secondary supervisors must be hidden when showDoctorInfo is false');
  });
});
