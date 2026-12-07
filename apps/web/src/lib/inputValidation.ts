import { NextResponse } from 'next/server';

export class PayloadValidationError extends Error {
  public readonly code = 'VALIDATION_ERROR';
  public readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'PayloadValidationError';
    this.field = field;
  }
}

export type FieldKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'array'
  | 'object'
  | 'any';

export interface FieldSpec {
  type: FieldKind;
  required?: boolean;
  nullable?: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  enum?: readonly string[];
}

export type StrictSchemaSpec = Record<string, FieldSpec>;

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

/**
 * Ensures incoming JSON body is a plain non-array object free of prototype pollution keys.
 */
export function assertPlainObject(
  input: unknown,
  errorMessage = 'البيانات المرسلة يجب أن تكون كائن JSON صالح'
): Record<string, any> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PayloadValidationError(errorMessage);
  }
  for (const key of Object.keys(input as Record<string, unknown>)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      throw new PayloadValidationError('تم رفض حقل غير مسموح به في الطلب', key);
    }
  }
  return input as Record<string, any>;
}

/**
 * Validates and extracts strictly allow-listed fields from an untrusted request body (AUD-94).
 *
 * - Rejects unknown keys when `strict: true` (default `false` picks only allow-listed keys so
 *   existing UI clients with additive metadata do not break, while never spreading raw `...body`).
 * - Always rejects prototype-pollution keys and wrong primitive types / out-of-range numbers / oversized strings.
 */
export function validatePayload<T extends Record<string, any> = Record<string, any>>(
  input: unknown,
  schema: StrictSchemaSpec,
  options: { rejectUnknown?: boolean; maxKeys?: number } = {}
): T {
  const obj = assertPlainObject(input);
  const keys = Object.keys(obj);
  if (options.maxKeys && keys.length > options.maxKeys) {
    throw new PayloadValidationError('عدد الحقول المرسلة يتجاوز الحد المسموح به');
  }

  if (options.rejectUnknown) {
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(schema, key)) {
        throw new PayloadValidationError(`حقل غير مسموح به: ${key}`, key);
      }
    }
  }

  const out: Record<string, any> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const hasKey = Object.prototype.hasOwnProperty.call(obj, key);
    const val = hasKey ? obj[key] : undefined;

    if (val === undefined) {
      if (spec.required) {
        throw new PayloadValidationError(`الحقل المطلوب مفقود: ${key}`, key);
      }
      continue;
    }

    if (val === null) {
      if (spec.nullable !== false && !spec.required) {
        out[key] = null;
        continue;
      }
      throw new PayloadValidationError(`قيمة فارغة غير مسموح بها للحقل: ${key}`, key);
    }

    switch (spec.type) {
      case 'string': {
        if (typeof val !== 'string' && typeof val !== 'number') {
          throw new PayloadValidationError(`يجب أن يكون الحقل (${key}) نصياً`, key);
        }
        const str = String(val);
        if (spec.maxLength !== undefined && str.length > spec.maxLength) {
          throw new PayloadValidationError(`يتجاوز الحقل (${key}) الطول الأقصى المسموح`, key);
        }
        if (spec.enum && !spec.enum.includes(str)) {
          throw new PayloadValidationError(`قيمة غير صالحة للحقل (${key})`, key);
        }
        out[key] = str;
        break;
      }
      case 'number': {
        if (val === '') {
          if (spec.nullable !== false && !spec.required) {
            out[key] = null;
            break;
          }
          throw new PayloadValidationError(`يجب أن يكون الحقل (${key}) رقماً صالحاً`, key);
        }
        const num = typeof val === 'number' ? val : Number(val);
        if (!Number.isFinite(num)) {
          throw new PayloadValidationError(`يجب أن يكون الحقل (${key}) رقماً صالحاً`, key);
        }
        if (spec.min !== undefined && num < spec.min) {
          throw new PayloadValidationError(`قيمة الحقل (${key}) أقل من الحد الأدنى المسموح`, key);
        }
        if (spec.max !== undefined && num > spec.max) {
          throw new PayloadValidationError(`قيمة الحقل (${key}) تتجاوز الحد الأقصى المسموح`, key);
        }
        out[key] = num;
        break;
      }
      case 'boolean': {
        if (typeof val !== 'boolean') {
          throw new PayloadValidationError(`يجب أن يكون الحقل (${key}) قيمة منطقية`, key);
        }
        out[key] = val;
        break;
      }
      case 'array': {
        if (!Array.isArray(val)) {
          throw new PayloadValidationError(`يجب أن يكون الحقل (${key}) مصفوفة`, key);
        }
        if (spec.maxLength !== undefined && val.length > spec.maxLength) {
          throw new PayloadValidationError(`حجم المصفوفة (${key}) يتجاوز الحد المسموح`, key);
        }
        out[key] = val;
        break;
      }
      case 'object': {
        if (typeof val !== 'object' || Array.isArray(val)) {
          throw new PayloadValidationError(`يجب أن يكون الحقل (${key}) كائناً`, key);
        }
        out[key] = val;
        break;
      }
      case 'any': {
        out[key] = val;
        break;
      }
    }
  }

  return out as T;
}

/**
 * Picks only explicit allow-listed keys from a plain object (never spreads raw `...body`).
 */
export function pickAllowedFields<T extends Record<string, any> = Record<string, any>>(
  input: unknown,
  allowedKeys: readonly string[]
): Partial<T> {
  const obj = assertPlainObject(input);
  const out: Record<string, any> = {};
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out as Partial<T>;
}

export function validationErrorResponse(err: PayloadValidationError): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: 'VALIDATION_ERROR',
      field: err.field,
      message: err.message,
    },
    { status: 400 }
  );
}
