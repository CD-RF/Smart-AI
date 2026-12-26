import { z } from "zod";

export const taskCreateSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  region: z.string().trim().max(100).optional(),
  year: z.string().regex(/^\d{4}$/).optional(),
  serviceType: z.enum(["medical_insurance", "student_aid", "elderly_disability_service"]).optional(),
});

export const chatRequestSchema = z.object({
  taskId: z.string().regex(/^demo_[a-z0-9-]+$/),
  region: z.string().trim().min(1).max(100).optional(),
  year: z.string().regex(/^\d{4}$/).optional(),
  aidScope: z.object({
    school: z.string().trim().min(1).max(80),
    academicYear: z.string().regex(/^20\d{2}-20\d{2}$/),
  }).optional(),
  clarification: z.string().trim().min(1).max(1000).optional(),
  answers: z.array(z.object({
    question: z.string().trim().min(1).max(200),
    answer: z.string().trim().min(1).max(300),
  })).max(8).optional(),
  followUp: z.object({
    kind: z.enum(["question", "other"]),
    text: z.string().trim().min(1).max(500),
  }).optional(),
  /** 用户主动要求核验官网原文；不传则按覆盖率条件触发。 */
  verify: z.boolean().optional(),
});

export const documentMetadataSchema = z.object({
  mimeType: z.enum(["image/jpeg", "image/png", "application/pdf"]),
  size: z.number().int().positive().max(10 * 1024 * 1024),
});

export const policySearchSchema = z.object({
  query: z.string().trim().min(1).max(1000),
  region: z.string().trim().min(1).max(100),
  serviceType: z.enum(["medical_insurance", "student_aid", "elderly_disability_service"]),
  year: z.string().regex(/^\d{4}$/),
});

export const confirmationSchema = z.object({
  taskId: z.string().regex(/^demo_[a-z0-9-]+$/),
  acknowledged: z.literal(true),
  /** 用户逐条勾选过的提示，会写进《办理前自查告知书》，所以限制条数与长度。 */
  risks: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
});
