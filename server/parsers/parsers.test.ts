// 解析器测试：样本均为合成数据，按调研记录的真实导出格式构造（表头前的说明行、GB18030、单号尾部制表符、千分位）。
import iconv from 'iconv-lite';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { RuleError } from '../services/errors.ts';
import { parseBill } from './index.ts';

const ALIPAY_APP_HEADER = '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,';
const alipayApp = (preamble: string[], company = '支付宝（中国）网络技术有限公司') =>
  [
    '------------------------------------------------------------------------------------',
    ...preamble,
    `------------------------${company}  电子客户回单------------------------`,
    ALIPAY_APP_HEADER,
    '2026-12-04 19:42:10,餐饮美食,美团外卖,mei***@meituan.com,黄焖鸡米饭,支出,36.80,余额,交易成功,2026120422001400001\t,T2026120419420001\t,,',
    '2026-12-03 18:20:00,退款,京东,jd***@jd.com,"退款-USB-C 扩展坞,七合一",不计收支,129.00,余额,退款成功,2026120122001100001_R1\t,\t,,',
    '2026-12-02 10:00:00,充值缴费,一卡通充值,/,一卡通,支出,50.00,余额,交易关闭,2026120222001500009\t,\t,,',
    '2026-12-01 09:00:00,投资理财,余额宝,/,余额宝-单次转入,不计收支,"1,000.00",招商银行储蓄卡(4567),交易成功,2026120122001600002\t,\t,,',
  ].join('\r\n');
const PREAMBLE = ['导出信息：', '姓名：测试用户', '起始时间：[2026-12-01 00:00:00]    终止时间：[2026-12-04 23:59:59]', '导出交易类型：[全部]', '共4笔记录', '', '特别提示：', '1.本回单内容可表明支付宝受理了相关交易。'];

const alipayWeb = [
  '支付宝交易记录明细查询',
  '账号:[test@example.com]',
  '起始日期:[2026-12-01 00:00:00]    终止日期:[2026-12-04 23:59:59]',
  '---------------------------------交易记录明细列表------------------------------------',
  '交易号                  ,商家订单号               ,交易创建时间              ,付款时间                ,最近修改时间              ,交易来源地     ,类型              ,交易对方            ,商品名称                ,金额（元）   ,收/支     ,交易状态    ,服务费（元）   ,成功退款（元）  ,备注                  ,资金状态     ,',
  '2026120422001400001     ,T2026120419420001        ,2026-12-04 19:42:10      ,2026-12-04 19:42:11    ,2026-12-04 19:42:11      ,其他（包括阿里巴巴和外部商家）,即时到账交易      ,美团外卖            ,黄焖鸡米饭              ,36.80        ,支出      ,交易成功    ,0.00           ,0.00           ,                      ,已支出       ,',
  '2026120422001400002     ,                         ,2026-12-04 08:15:00      ,2026-12-04 08:15:00    ,2026-12-04 08:15:00      ,其他（包括阿里巴巴和外部商家）,即时到账交易      ,上海地铁            ,Metro大都会             ,4.00         ,支出      ,交易成功    ,0.00           ,0.00           ,                      ,已支出       ,',
  '------------------------------------------------------------------------------------',
  '共2笔记录',
  '已收入:0笔,0.00元',
].join('\r\n');

const WECHAT_HEADER = ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'];
const WECHAT_ROWS = [
  ['2026-12-05 07:50:01', '商户消费', '爱奇艺', '爱奇艺黄金VIP会员 连续包月', '支出', '¥25.00', '零钱', '支付成功', '4200002026120500001\t', '10002026120500001\t', '/'],
  ['2026-12-05 18:00:00', '微信红包', '小明', '/', '收入', '¥66.00', '/', '已存入零钱', '1000039901202612050001\t', '/', '/'],
  ['2026-12-04 09:00:00', '零钱通转入', '零钱通', '/', '/', '¥1,234.50', '零钱', '支付成功', '1000050001202612040001\t', '/', '/'],
];
const wechatPreamble = ['微信支付账单明细', '微信昵称：[测试]', '起始时间：[2026-12-04 00:00:00] 终止时间：[2026-12-05 23:59:59]', '导出类型：[全部]', '', '共3笔记录', '收入：1笔 66.00元', '支出：1笔 25.00元', '中性交易：1笔 1,234.50元', '注：', '1. 充值/提现/理财通购买/零钱通存取/信用卡还款等交易，将计入中性交易', '', '----------------------微信支付账单明细列表--------------------'];
const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const wechatCsv = '﻿' + [...wechatPreamble.map((l) => `${l},,,,,,,,,,`), WECHAT_HEADER.join(','), ...WECHAT_ROWS.map((r) => r.map(csvCell).join(','))].join('\n');

function xlsx(rows: (string | number)[][]): Uint8Array {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const shared: string[] = [];
  const col = (i: number) => String.fromCharCode(65 + i);
  const sheetRows = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${col(ci)}${ri + 1}`;
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    shared.push(v);
    return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`;
  }).join('')}</row>`).join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8(`<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`),
  });
}

describe('支付宝 App CSV', () => {
  const bytes = iconv.encode(alipayApp(PREAMBLE), 'gb18030');
  it('按 GB18030 解码并自动识别格式', () => {
    const bill = parseBill(bytes);
    expect([bill.platform, bill.format, bill.rows.length]).toEqual(['alipay', 'alipay-app-csv', 4]);
  });
  it('保留交易单号（去掉尾部制表符）、商户单号、交易对方、付款方式与状态原文、原始行', () => {
    const [first, refund, , yeb] = parseBill(bytes).rows;
    expect(first).toMatchObject({
      time: '2026-12-04 19:42:10', direction: '支出', amount: 3680, counterparty: '美团外卖', goods: '黄焖鸡米饭', payMethod: '余额', status: '交易成功',
      platformTxId: '2026120422001400001', merchantOrderId: 'T2026120419420001', txType: '餐饮美食',
    });
    expect(first.raw['交易对方']).toBe('美团外卖');
    expect(refund).toMatchObject({ goods: '退款-USB-C 扩展坞,七合一', platformTxId: '2026120122001100001_R1', merchantOrderId: '' });
    expect(yeb.amount).toBe(100000);
  });
  it('表头前的说明行增减不影响解析；换了公司名也能识别', () => {
    const fewer = parseBill(iconv.encode(alipayApp(PREAMBLE.slice(0, 3)), 'gb18030'));
    const renamed = parseBill(iconv.encode(alipayApp([...PREAMBLE, '2.新增一行说明'], '支付宝支付科技有限公司'), 'gb18030'));
    expect(fewer.rows.map((r) => r.platformTxId)).toEqual(parseBill(bytes).rows.map((r) => r.platformTxId));
    expect(renamed.rows).toHaveLength(4);
  });
});

describe('支付宝网页 CSV', () => {
  it('识别网页版，去掉列宽补齐的空格，遇到分隔线截断尾部汇总', () => {
    const bill = parseBill(iconv.encode(alipayWeb, 'gb18030'));
    expect([bill.platform, bill.format]).toEqual(['alipay', 'alipay-web-csv']);
    expect(bill.rows).toHaveLength(2);
    expect(bill.rows[0]).toMatchObject({ time: '2026-12-04 19:42:10', counterparty: '美团外卖', amount: 3680, direction: '支出', status: '交易成功', platformTxId: '2026120422001400001', merchantOrderId: 'T2026120419420001', goods: '黄焖鸡米饭' });
  });
});

describe('微信 CSV', () => {
  it('UTF-8（带 BOM）；金额去掉 ¥ 与千分位；中性交易收/支为「/」', () => {
    const bill = parseBill(new TextEncoder().encode(wechatCsv));
    expect([bill.platform, bill.format, bill.rows.length]).toEqual(['wechat', 'wechat-csv', 3]);
    expect(bill.rows[0]).toMatchObject({ counterparty: '爱奇艺', amount: 2500, payMethod: '零钱', status: '支付成功', platformTxId: '4200002026120500001', merchantOrderId: '10002026120500001', txType: '商户消费', direction: '支出' });
    expect(bill.rows[1]).toMatchObject({ direction: '收入', payMethod: '', goods: '', merchantOrderId: '' });
    expect(bill.rows[2]).toMatchObject({ direction: '/', amount: 123450, txType: '零钱通转入' });
  });
});

describe('微信 XLSX', () => {
  it('读取第一张表；数字金额与日期序列号也能解析', () => {
    const rows: (string | number)[][] = [...wechatPreamble.map((l) => [l]), WECHAT_HEADER, WECHAT_ROWS[0], [46361.75, '商户消费', '美团外卖', '轻食沙拉', '支出', 33, '零钱', '支付成功', '4200002026120500003', '10002026120500003', '/']];
    const bill = parseBill(xlsx(rows));
    expect([bill.platform, bill.format, bill.rows.length]).toEqual(['wechat', 'wechat-xlsx', 2]);
    expect(bill.rows[0]).toMatchObject({ counterparty: '爱奇艺', amount: 2500, platformTxId: '4200002026120500001' });
    expect(bill.rows[1]).toMatchObject({ time: '2026-12-05 18:00:00', amount: 3300 });
  });
});

describe('无法识别的文件', () => {
  it('给出明确原因', () => {
    expect(() => parseBill(new TextEncoder().encode('a,b,c\n1,2,3'))).toThrow(RuleError);
    expect(() => parseBill(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).toThrow(RuleError);
  });
});
