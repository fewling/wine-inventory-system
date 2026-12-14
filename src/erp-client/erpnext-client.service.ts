import { BadGatewayException, Injectable } from '@nestjs/common';

export type ErpMode = 'local' | 'erpnext';

@Injectable()
export class ErpNextClientService {
  getMode(): ErpMode {
    const mode = (process.env.ERP_MODE || 'local').trim().toLowerCase();
    return mode === 'erpnext' ? 'erpnext' : 'local';
  }

  private getBaseUrl(): string {
    return (process.env.ERPNEXT_URL || 'http://erpnext:8000').replace(/\/+$/, '');
  }

  private getHeaders(): Record<string, string> {
    const apiKey = process.env.ERPNEXT_API_KEY || '';
    const apiSecret = process.env.ERPNEXT_API_SECRET || '';
    return {
      Authorization: `token ${apiKey}:${apiSecret}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  private buildResourceUrl(doctype: string, name?: string): string {
    const encodedDoctype = encodeURIComponent(doctype);
    if (name !== undefined) {
      return `${this.getBaseUrl()}/api/resource/${encodedDoctype}/${encodeURIComponent(name)}`;
    }
    return `${this.getBaseUrl()}/api/resource/${encodedDoctype}`;
  }

  private async requestJson<T>(url: string, init: RequestInit): Promise<{ status: number; data: T }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(url, {
        ...init,
        headers: {
          ...this.getHeaders(),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: controller.signal,
      });

      if (response.status === 404) {
        return { status: 404, data: null as unknown as T };
      }

      if (!response.ok) {
        throw new BadGatewayException(`ERPNext request failed with status ${response.status}`);
      }

      const json = (await response.json()) as { data?: T } | T;
      const extracted =
        json && typeof json === 'object' && 'data' in json
          ? (json as { data: T }).data
          : (json as T);
      return { status: response.status, data: extracted };
    } catch (error) {
      if (error instanceof BadGatewayException) {
        throw error;
      }
      throw new BadGatewayException('ERPNext upstream service unavailable');
    } finally {
      clearTimeout(timeout);
    }
  }

  async getResource<T = any>(doctype: string, name: string): Promise<T | null> {
    if (this.getMode() === 'local') {
      return null;
    }

    const url = this.buildResourceUrl(doctype, name);
    const res = await this.requestJson<T>(url, { method: 'GET' });
    if (res.status === 404) {
      return null;
    }
    return res.data ?? null;
  }

  async listResources<T = any>(
    doctype: string,
    params?: Record<string, string>,
  ): Promise<T[]> {
    if (this.getMode() === 'local') {
      return [];
    }

    let url = this.buildResourceUrl(doctype);
    if (params && Object.keys(params).length > 0) {
      const qs = new URLSearchParams(params).toString();
      url = `${url}?${qs}`;
    }

    const res = await this.requestJson<T[]>(url, { method: 'GET' });
    return Array.isArray(res.data) ? res.data : [];
  }

  async createResource<T = any>(
    doctype: string,
    payload: Record<string, any>,
  ): Promise<T> {
    if (this.getMode() === 'local') {
      return payload as T;
    }

    const url = this.buildResourceUrl(doctype);
    const res = await this.requestJson<T>(url, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res.data;
  }

  async updateResource<T = any>(
    doctype: string,
    name: string,
    payload: Record<string, any>,
  ): Promise<T> {
    if (this.getMode() === 'local') {
      return payload as T;
    }

    const url = this.buildResourceUrl(doctype, name);
    const res = await this.requestJson<T>(url, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return res.data;
  }

  async syncPurchaseOrder(
    po: Record<string, any>,
  ): Promise<{ synced: boolean; externalRef?: string }> {
    if (this.getMode() === 'local') {
      return { synced: false };
    }

    const warehouse = process.env.ERPNEXT_DEFAULT_WAREHOUSE || 'Main Cellar - WI';
    const company = process.env.ERPNEXT_DEFAULT_COMPANY || 'Wine Inventory Demo';

    const rawItems = Array.isArray(po.items) ? po.items : [];
    const payload: Record<string, any> = {
      doctype: 'Purchase Order',
      company,
      supplier: po.supplierCode || po.supplierName || String(po.supplierId ?? ''),
      transaction_date: po.orderDate || new Date().toISOString().slice(0, 10),
      schedule_date: po.expectedDate || po.orderDate || new Date().toISOString().slice(0, 10),
      wine_created_by: po.createdBy || 'USER',
      wine_idempotency_key: po.idempotencyKey ?? undefined,
      items: rawItems.map((item: Record<string, any>) => ({
        item_code: item.sku,
        qty: item.orderedQty,
        rate: item.unitCost,
        warehouse,
      })),
    };

    const created = await this.createResource<Record<string, any>>(
      'Purchase Order',
      payload,
    );

    const externalRef =
      created && typeof created.name === 'string'
        ? created.name
        : typeof po.poNumber === 'string'
          ? po.poNumber
          : undefined;

    return {
      synced: true,
      ...(externalRef ? { externalRef } : {}),
    };
  }
}
