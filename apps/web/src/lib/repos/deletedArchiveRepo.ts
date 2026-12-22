import {
  recomputeDailyFinancialSummariesInTx,
  recomputeDailyTestUsageSummariesInTx,
  toLocalDayString,
} from '../dbMigration';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { requireClinicalAuditInTx } from '../auditContext';
import { recordAuditLogInTx } from './auditRepo';
import {
  bumpEntityCountCacheEpoch,
  bumpFinancialCacheVersion,
  bumpSampleRepoCacheVersion,
  clampLimit,
  ensureDbReady,
  ensureReadOnlyDbReady,
  toIsoString,
} from './dbMode';
import { allocateNextVoucherInTx, invalidateSampleQueueStatsCache } from './sampleRepo';

export type RestorableEntityType =
  | 'PATIENT'
  | 'SAMPLE'
  | 'INVENTORY'
  | 'DOCTOR'
  | 'STAFF'
  | 'DEVICE';

export interface DeletedArchiveResult {
  counts: {
    patients: number;
    samples: number;
    inventory: number;
    doctors: number;
    staff: number;
    devices: number;
    total: number;
  };
  items: {
    patients: Array<{
      id: string;
      name: string;
      phone: string | null;
      gender: string;
      age: number | null;
      sampleCount: number;
      deletedAt: string | null;
      createdAt: string | null;
    }>;
    samples: Array<{
      id: string;
      sampleNumber: number;
      patientId: string;
      patientName: string;
      patientIsDeleted: boolean;
      status: string;
      priceTotal: number;
      paidAmount: number;
      remainingAmount: number;
      deletedAt: string | null;
      createdAt: string | null;
    }>;
    inventory: Array<{
      id: string;
      name: string;
      category: string | null;
      quantity: number;
      unit: string;
      lotCount: number;
      transactionCount: number;
      updatedAt: string | null;
    }>;
    doctors: Array<{
      id: string;
      name: string;
      specialty: string | null;
      phone: string | null;
      commissionPercent: number;
      sampleCount: number;
      createdAt: string | null;
    }>;
    staff: Array<{
      id: string;
      name: string;
      username: string;
      role: string;
      phone: string | null;
      createdAt: string | null;
    }>;
    devices: Array<{
      id: string;
      name: string;
      brand: string;
      model: string;
      protocol: string;
      mappingCount: number;
      rawLogCount: number;
      createdAt: string | null;
    }>;
  };
}

/**
 * AUD-62: Lists all soft-deleted clinical entities (`Patient`, `Sample`) and soft-disabled
 * operational entities (`InventoryItem`, `ReferringDoctor`, `Staff`, `LabDevice`) using the
 * dedicated read-only SQLite connection. Never leaks credential hashes (`passwordHash`).
 */
export async function listDeletedArchiveSql(
  options: { type?: string; limit?: number } = {}
): Promise<DeletedArchiveResult> {
  const client = await ensureReadOnlyDbReady();
  const limit = clampLimit(options.limit, 100, 300);
  const typeFilter = String(options.type || 'ALL').trim().toUpperCase();
  const want = (t: RestorableEntityType) => typeFilter === 'ALL' || typeFilter === t;

  const [
    patientRows,
    sampleRows,
    inventoryRows,
    doctorRows,
    staffRows,
    deviceRows,
    patientCount,
    sampleCount,
    inventoryCount,
    doctorCount,
    staffCount,
    deviceCount,
  ] = await withSqliteRetry(
    () =>
      Promise.all([
        want('PATIENT')
          ? client.patient.findMany({
              where: { isDeleted: true },
              orderBy: [{ deletedAt: 'desc' }, { createdAt: 'desc' }],
              take: limit,
              select: {
                id: true,
                name: true,
                phone: true,
                gender: true,
                age: true,
                deletedAt: true,
                createdAt: true,
                _count: { select: { samples: true } },
              },
            })
          : Promise.resolve([]),
        want('SAMPLE')
          ? client.sample.findMany({
              where: { isDeleted: true },
              orderBy: [{ deletedAt: 'desc' }, { createdAt: 'desc' }],
              take: limit,
              select: {
                id: true,
                sampleNumber: true,
                patientId: true,
                status: true,
                priceTotal: true,
                paidAmount: true,
                remainingAmount: true,
                deletedAt: true,
                createdAt: true,
                patient: { select: { id: true, name: true, isDeleted: true } },
              },
            })
          : Promise.resolve([]),
        want('INVENTORY')
          ? client.inventoryItem.findMany({
              where: { isActive: false },
              orderBy: { name: 'asc' },
              take: limit,
              select: {
                id: true,
                name: true,
                category: true,
                quantity: true,
                unit: true,
                receivedDate: true,
                _count: { select: { lots: true, transactions: true } },
              },
            })
          : Promise.resolve([]),
        want('DOCTOR')
          ? client.referringDoctor.findMany({
              where: { isActive: false },
              orderBy: { name: 'asc' },
              take: limit,
              select: {
                id: true,
                name: true,
                specialty: true,
                phone: true,
                commissionPercent: true,
                createdAt: true,
                _count: { select: { samples: true } },
              },
            })
          : Promise.resolve([]),
        want('STAFF')
          ? client.staff.findMany({
              where: { active: false },
              orderBy: { name: 'asc' },
              take: limit,
              select: {
                id: true,
                name: true,
                username: true,
                role: true,
                phone: true,
                createdAt: true,
              },
            })
          : Promise.resolve([]),
        want('DEVICE')
          ? client.labDevice.findMany({
              where: { isActive: false },
              orderBy: { name: 'asc' },
              take: limit,
              select: {
                id: true,
                name: true,
                brand: true,
                model: true,
                protocol: true,
                createdAt: true,
                _count: { select: { mappings: true, logs: true } },
              },
            })
          : Promise.resolve([]),
        client.patient.count({ where: { isDeleted: true } }),
        client.sample.count({ where: { isDeleted: true } }),
        client.inventoryItem.count({ where: { isActive: false } }),
        client.referringDoctor.count({ where: { isActive: false } }),
        client.staff.count({ where: { active: false } }),
        client.labDevice.count({ where: { isActive: false } }),
      ]),
    'deleted-archive-list'
  );

  const counts = {
    patients: Number(patientCount || 0),
    samples: Number(sampleCount || 0),
    inventory: Number(inventoryCount || 0),
    doctors: Number(doctorCount || 0),
    staff: Number(staffCount || 0),
    devices: Number(deviceCount || 0),
    total:
      Number(patientCount || 0) +
      Number(sampleCount || 0) +
      Number(inventoryCount || 0) +
      Number(doctorCount || 0) +
      Number(staffCount || 0) +
      Number(deviceCount || 0),
  };

  return {
    counts,
    items: {
      patients: patientRows.map((p: any) => ({
        id: String(p.id),
        name: String(p.name || ''),
        phone: p.phone ?? null,
        gender: String(p.gender || 'ذكر'),
        age: p.age != null ? Number(p.age) : null,
        sampleCount: Number(p._count?.samples || 0),
        deletedAt: toIsoString(p.deletedAt),
        createdAt: toIsoString(p.createdAt),
      })),
      samples: sampleRows.map((s: any) => ({
        id: String(s.id),
        sampleNumber: Number(s.sampleNumber),
        patientId: String(s.patientId),
        patientName: String(s.patient?.name || ''),
        patientIsDeleted: Boolean(s.patient?.isDeleted),
        status: String(s.status || 'RECEIVED'),
        priceTotal: Number(s.priceTotal || 0),
        paidAmount: Number(s.paidAmount || 0),
        remainingAmount: Number(s.remainingAmount || 0),
        deletedAt: toIsoString(s.deletedAt),
        createdAt: toIsoString(s.createdAt),
      })),
      inventory: inventoryRows.map((it: any) => ({
        id: String(it.id),
        name: String(it.name || ''),
        category: it.category ?? null,
        quantity: Number(it.quantity || 0),
        unit: String(it.unit || 'عبوة'),
        lotCount: Number(it._count?.lots || 0),
        transactionCount: Number(it._count?.transactions || 0),
        updatedAt: toIsoString(it.receivedDate),
      })),
      doctors: doctorRows.map((d: any) => ({
        id: String(d.id),
        name: String(d.name || ''),
        specialty: d.specialty ?? null,
        phone: d.phone ?? null,
        commissionPercent: Number(d.commissionPercent || 0),
        sampleCount: Number(d._count?.samples || 0),
        createdAt: toIsoString(d.createdAt),
      })),
      staff: staffRows.map((st: any) => ({
        id: String(st.id),
        name: String(st.name || ''),
        username: String(st.username || ''),
        role: String(st.role || 'TECHNICIAN'),
        phone: st.phone ?? null,
        createdAt: toIsoString(st.createdAt),
      })),
      devices: deviceRows.map((dev: any) => ({
        id: String(dev.id),
        name: String(dev.name || ''),
        brand: String(dev.brand || ''),
        model: String(dev.model || ''),
        protocol: String(dev.protocol || ''),
        mappingCount: Number(dev._count?.mappings || 0),
        rawLogCount: Number(dev._count?.logs || 0),
        createdAt: toIsoString(dev.createdAt),
      })),
    },
  };
}

/**
 * Re-instates a sample's paid revenue via an immutable `INCOME_SAMPLE` voucher when the sample
 * was previously reversed upon soft-deletion (`VOID_SAMPLE_DELETE:<sampleId>`), keeping the
 * accounting ledger append-only and `DailyFinancialSummary` exact to the single dinar.
 */
async function reinstateSampleFinancialsInTx(
  tx: any,
  sample: {
    id: string;
    sampleNumber: number;
    patientId: string;
    doctorId: string | null;
    paidAmount: number;
    paymentMethod: string | null;
  },
  now: Date,
  touchedDays: Set<string>
): Promise<number | null> {
  const paid = Math.max(0, Number(sample.paidAmount || 0));
  if (paid <= 0) return null;

  const [voidCount, restoreCount] = await Promise.all([
    tx.financialTransaction.count({
      where: {
        sampleId: sample.id,
        type: 'REFUND',
        notes: { contains: `VOID_SAMPLE_DELETE:${sample.id}` },
      },
    }),
    tx.financialTransaction.count({
      where: {
        sampleId: sample.id,
        type: 'INCOME_SAMPLE',
        notes: { contains: `RESTORE_SAMPLE:${sample.id}` },
      },
    }),
  ]);

  if (voidCount <= restoreCount) {
    return null;
  }

  const voucherNumber = await allocateNextVoucherInTx(tx);
  touchedDays.add(toLocalDayString(now));
  await tx.financialTransaction.create({
    data: {
      voucherNumber,
      type: 'INCOME_SAMPLE',
      category: 'استعادة عينة محذوفة',
      amount: paid,
      paymentMethod: sample.paymentMethod || 'نقداً',
      patientId: sample.patientId,
      sampleId: sample.id,
      doctorId: sample.doctorId ?? null,
      description: `إعادة قيد إيراد العينة المستعادة #${sample.sampleNumber}`,
      notes: `RESTORE_SAMPLE:${sample.id} | سند استعادة #${voucherNumber}`,
      createdAt: now,
    },
  });
  return voucherNumber;
}

/**
 * AUD-62: Atomically restores a soft-deleted Patient/Sample or re-enables a soft-disabled
 * InventoryItem/ReferringDoctor/Staff/LabDevice, syncing DailyFinancialSummary,
 * DailyTestUsageSummary, patient_fts (automatically via isDeleted=0), and AuditLog in ONE tx.
 */
export async function restoreDeletedEntitySql(params: {
  entityType: RestorableEntityType;
  id: string;
  restoreSamples?: boolean;
}): Promise<{
  restored: boolean;
  entityType: RestorableEntityType;
  id: string;
  restoredSampleIds?: string[];
  parentPatientRestored?: boolean;
  message: string;
}> {
  const entityType = String(params.entityType || '').trim().toUpperCase() as RestorableEntityType;
  const id = String(params.id || '').trim();
  if (!id) {
    return { restored: false, entityType, id, message: 'معرّف السجل مطلوب' };
  }

  const client = await ensureDbReady();
  const now = new Date();

  const outcome = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        if (entityType === 'PATIENT') {
          const patient = await tx.patient.findFirst({
            where: { id, isDeleted: true },
          });
          if (!patient) {
            return {
              restored: false,
              entityType,
              id,
              message: 'ملف المريض غير موجود في سلة المحذوفات',
            };
          }

          await tx.patient.update({
            where: { id: patient.id },
            data: { isDeleted: false, deletedAt: null },
          });

          const touchedDays = new Set<string>();
          const restoredSampleIds: string[] = [];

          if (params.restoreSamples !== false) {
            const deletedSamples = await tx.sample.findMany({
              where: { patientId: patient.id, isDeleted: true },
              select: {
                id: true,
                sampleNumber: true,
                patientId: true,
                doctorId: true,
                paidAmount: true,
                paymentMethod: true,
                createdAt: true,
              },
            });

            if (deletedSamples.length > 0) {
              await tx.sample.updateMany({
                where: { id: { in: deletedSamples.map((s) => s.id) } },
                data: { isDeleted: false, deletedAt: null },
              });
              for (const s of deletedSamples) {
                restoredSampleIds.push(s.id);
                touchedDays.add(toLocalDayString(s.createdAt));
                await reinstateSampleFinancialsInTx(tx, s, now, touchedDays);
              }
            }
          }

          const daysArr = Array.from(touchedDays).filter(Boolean);
          if (daysArr.length > 0) {
            await recomputeDailyFinancialSummariesInTx(tx, daysArr);
            await recomputeDailyTestUsageSummariesInTx(tx, daysArr);
          }

          await requireClinicalAuditInTx(tx, {
            action: 'RESTORE',
            entity: 'PATIENT',
            entityId: patient.id,
            details: {
              summary: `استعادة ملف المريض من سلة المحذوفات: ${patient.name} (${restoredSampleIds.length} عينة)`,
              patientName: patient.name,
              restoredSampleIds,
            },
          });

          return {
            restored: true,
            entityType,
            id: patient.id,
            restoredSampleIds,
            message: `تمت استعادة ملف المريض (${patient.name}) بنجاح`,
          };
        }

        if (entityType === 'SAMPLE') {
          const sample = await tx.sample.findFirst({
            where: { id, isDeleted: true },
            include: { patient: true },
          });
          if (!sample) {
            return {
              restored: false,
              entityType,
              id,
              message: 'العينة غير موجودة في سلة المحذوفات',
            };
          }

          let parentPatientRestored = false;
          if (sample.patient?.isDeleted) {
            await tx.patient.update({
              where: { id: sample.patient.id },
              data: { isDeleted: false, deletedAt: null },
            });
            parentPatientRestored = true;
          }

          await tx.sample.update({
            where: { id: sample.id },
            data: { isDeleted: false, deletedAt: null },
          });

          const touchedDays = new Set<string>([toLocalDayString(sample.createdAt)].filter(Boolean));
          await reinstateSampleFinancialsInTx(
            tx,
            {
              id: sample.id,
              sampleNumber: sample.sampleNumber,
              patientId: sample.patientId,
              doctorId: sample.doctorId ?? null,
              paidAmount: Number(sample.paidAmount || 0),
              paymentMethod: sample.paymentMethod ?? 'نقداً',
            },
            now,
            touchedDays
          );

          const daysArr = Array.from(touchedDays).filter(Boolean);
          if (daysArr.length > 0) {
            await recomputeDailyFinancialSummariesInTx(tx, daysArr);
            await recomputeDailyTestUsageSummariesInTx(tx, daysArr);
          }

          await requireClinicalAuditInTx(tx, {
            action: 'RESTORE',
            entity: 'SAMPLE',
            entityId: sample.id,
            details: {
              summary: `استعادة العينة #${sample.sampleNumber} من سلة المحذوفات${parentPatientRestored ? ' (مع استعادة ملف المريض المرتبط)' : ''}`,
              sampleNumber: sample.sampleNumber,
              parentPatientRestored,
            },
          });

          return {
            restored: true,
            entityType,
            id: sample.id,
            restoredSampleIds: [sample.id],
            parentPatientRestored,
            message: `تمت استعادة العينة #${sample.sampleNumber} بنجاح`,
          };
        }

        if (entityType === 'INVENTORY') {
          const item = await tx.inventoryItem.findFirst({
            where: { id, isActive: false },
            select: { id: true, name: true },
          });
          if (!item) {
            return { restored: false, entityType, id, message: 'الصنف المخزني غير موجود في سلة المحذوفات' };
          }
          await tx.inventoryItem.update({ where: { id: item.id }, data: { isActive: true } });
          await recordAuditLogInTx(tx, {
            action: 'RESTORE',
            entity: 'INVENTORY',
            entityId: item.id,
            details: `إعادة تفعيل الصنف المخزني من سلة المحذوفات: ${item.name}`,
          });
          return { restored: true, entityType, id: item.id, message: `تمت استعادة الصنف (${item.name}) بنجاح` };
        }

        if (entityType === 'DOCTOR') {
          const doc = await tx.referringDoctor.findFirst({
            where: { id, isActive: false },
            select: { id: true, name: true },
          });
          if (!doc) {
            return { restored: false, entityType, id, message: 'الطبيب غير موجود في سلة المحذوفات' };
          }
          await tx.referringDoctor.update({ where: { id: doc.id }, data: { isActive: true } });
          await recordAuditLogInTx(tx, {
            action: 'RESTORE',
            entity: 'DOCTOR',
            entityId: doc.id,
            details: `إعادة تفعيل الطبيب المحيل من سلة المحذوفات: ${doc.name}`,
          });
          return { restored: true, entityType, id: doc.id, message: `تمت استعادة الطبيب (${doc.name}) بنجاح` };
        }

        if (entityType === 'STAFF') {
          const staff = await tx.staff.findFirst({
            where: { id, active: false },
            select: { id: true, name: true, username: true },
          });
          if (!staff) {
            return { restored: false, entityType, id, message: 'حساب الموظف غير موجود في سلة المحذوفات' };
          }
          await tx.staff.update({ where: { id: staff.id }, data: { active: true } });
          await recordAuditLogInTx(tx, {
            action: 'RESTORE',
            entity: 'STAFF',
            entityId: staff.id,
            details: `إعادة تفعيل حساب الموظف من سلة المحذوفات: ${staff.name} (${staff.username})`,
          });
          return { restored: true, entityType, id: staff.id, message: `تمت استعادة حساب الموظف (${staff.name}) بنجاح` };
        }

        if (entityType === 'DEVICE') {
          const dev = await tx.labDevice.findFirst({
            where: { id, isActive: false },
            select: { id: true, name: true },
          });
          if (!dev) {
            return { restored: false, entityType, id, message: 'الجهاز غير موجود في سلة المحذوفات' };
          }
          await tx.labDevice.update({ where: { id: dev.id }, data: { isActive: true } });
          await recordAuditLogInTx(tx, {
            action: 'RESTORE',
            entity: 'DEVICE',
            entityId: dev.id,
            details: `إعادة تفعيل جهاز المختبر من سلة المحذوفات: ${dev.name}`,
          });
          return { restored: true, entityType, id: dev.id, message: `تمت استعادة الجهاز (${dev.name}) بنجاح` };
        }

        return { restored: false, entityType, id, message: 'نوع السجل غير مدعوم للاستعادة' };
      }, SQLITE_TX_OPTIONS),
    'deleted-archive-restore'
  );

  if (outcome.restored) {
    bumpEntityCountCacheEpoch();
    invalidateSampleQueueStatsCache();
    bumpSampleRepoCacheVersion();
    bumpFinancialCacheVersion();
  }

  return outcome;
}
