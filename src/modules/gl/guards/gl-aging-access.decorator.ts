import { SetMetadata } from "@nestjs/common";

export const GL_AGING_SIDE_KEY = "gl_aging_side";

export type GlAgingSide = "AR" | "AP";

/** Marks a route as AR or AP aging/open-items/statement for GlAgingAccessGuard. */
export const RequireGlAgingAccess = (side: GlAgingSide) =>
  SetMetadata(GL_AGING_SIDE_KEY, side);
