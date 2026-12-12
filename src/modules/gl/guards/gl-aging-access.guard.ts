import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { UserRole } from "@prisma/client";
import { PrismaService } from "../../../prisma/prisma.service";
import { AuthenticatedRequest } from "../../users/interfaces/current-user.interface";
import { GL_PERMISSIONS } from "../constants/gl-permission.constants";
import {
  GL_AGING_SIDE_KEY,
  GlAgingSide,
} from "./gl-aging-access.decorator";

/**
 * Authorizes GL AR/AP aging, open-items, statements, and party opening-balance.
 *
 * Allows when any of:
 * - JWT has `gl.view_aging` or `gl.post` (both sides)
 * - Tenant Admin (both sides)
 * - `can_see_ar_ap` (both sides)
 * - AP: `can_see_purchase_invoices` or `can_see_cost`
 * - AR: `can_see_sale_invoices` or `can_see_sales`
 *
 * Does not grant COA / voucher / manage_coa permissions.
 */
@Injectable()
export class GlAgingAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const side = this.reflector.getAllAndOverride<GlAgingSide | undefined>(
      GL_AGING_SIDE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!side) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.id || !user.tenantId) {
      throw new UnauthorizedException("Authentication required.");
    }

    if (user.role === UserRole.TENANT_ADMIN) {
      return true;
    }

    const perms = new Set(user.permissions ?? []);
    if (
      perms.has(GL_PERMISSIONS.VIEW_AGING) ||
      perms.has(GL_PERMISSIONS.POST)
    ) {
      return true;
    }

    const flags = await this.prisma.runWithTenant(user.tenantId, (tx) =>
      tx.user.findFirst({
        where: {
          id: user.id,
          tenant_id: user.tenantId,
          deleted_at: null,
        },
        select: {
          can_see_ar_ap: true,
          can_see_cost: true,
          can_see_purchase_invoices: true,
          can_see_sales: true,
          can_see_sale_invoices: true,
          role: true,
        },
      }),
    );

    if (!flags) {
      throw new ForbiddenException("User not found for AR/AP access check.");
    }

    if (flags.role === UserRole.TENANT_ADMIN || flags.can_see_ar_ap) {
      return true;
    }

    if (side === "AP") {
      if (flags.can_see_purchase_invoices || flags.can_see_cost) {
        return true;
      }
      throw new ForbiddenException(
        "Missing AP access. Need gl.view_aging or gl.post, can_see_ar_ap, can_see_purchase_invoices, or can_see_cost.",
      );
    }

    // AR
    if (flags.can_see_sale_invoices || flags.can_see_sales) {
      return true;
    }
    throw new ForbiddenException(
      "Missing AR access. Need gl.view_aging or gl.post, can_see_ar_ap, can_see_sale_invoices, or can_see_sales.",
    );
  }
}
