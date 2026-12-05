"""Read the sale/hand-in distinction in current and older character files."""

# All objectives in these three historical records were sellItem instructions.
# Old summary files could carry the quest ID and no objective text or item role.
LEGACY_SALES = {
    '673f629c5b555b53460cf827': {'Sell any items to Prapor', 'Sell any items to Ragman', 'Sell any items to Peacekeeper'},
    '6746053b5b555b53460d9896': {'Sell any items to Peacekeeper'},
    '6663149f1d3ec95634095e75': {'Sell Ragman any backpacks or tactical rigs'},
}
CIRCULATE = '6663149f1d3ec95634095e75'


def _legacy_sale(row):
    if not isinstance(row,dict):
        return False
    if row.get('category', 'quests') != 'quests' or row.get('source', 'quest') != 'quest':
        return False
    objectives = LEGACY_SALES.get(row.get('id'), ())
    return bool(objectives) and (not row.get('objective') or row['objective'] in objectives)


def _scope(row):
    if 'nearTerm' in row:
        return 'conditionalNow' if row['nearTerm'] else 'conditionalFuture'
    note = (row.get('note') or '').split(' · ')[0]
    return {'Active quest':'conditionalNow', 'Future quest':'conditionalFuture'}.get(note)


def _strip_caps(plan, field, removed):
    caps = plan.get(field) or {}
    if not removed or not caps:
        return True
    # Native historical sale rows were unrestricted, finite, independent
    # consumables. Their contribution is exactly additive, never shared.
    if not isinstance(caps,dict) or any(type(r.get('count')) is not int or r['count'] < 0
            or r.get('fiR') != 'unrestricted' or r.get('reusable') or r.get('batch')
            or not r.get('conditional') for r in removed):
        return False
    count = sum(r['count'] for r in removed)
    for cap in caps.values():
        if not isinstance(cap,dict):
            return False
        for target in [cap, cap.get('withRequired')]:
            if not isinstance(target, dict) or any(type(target.get(k)) is not int or target[k] < count for k in ('any','total')):
                return False
            target['any'] -= count
            target['total'] -= count
    return True


def normalize_legacy_sales(advice):
    """Repair the loaded copy of an old export. Never rewrite a player's file."""
    plan = advice.get('reservationPlan') or {}
    uses = plan.get('uses', [])
    removed = [r for r in uses if _legacy_sale(r)]
    old_sales = plan.pop('sellUses', None) or [dict(r,active=_scope(r) == 'conditionalNow') for r in removed]
    # The previous generation attached active and future sales to every eligible
    # item. Only Circulate names a particular category and carries a specific buyer.
    specific = [dict(id=r['id'],label=r['label'],objective=r['objective'],count=r.get('count'),fiR='unrestricted')
                for r in old_sales if isinstance(r,dict) and r.get('id') == CIRCULATE and r.get('active') is True
                and r.get('objective') in LEGACY_SALES[CIRCULATE] and r.get('label')
                and type(r.get('count')) is int and r['count'] > 0]
    if specific:
        advice.setdefault('sale', {}).setdefault('taskSales',specific)
    reasons = advice.get('reasons', [])
    examples = [r for r in reasons if _legacy_sale(r)]
    if not removed and not examples:
        return
    if removed:
        plan['uses'] = [r for r in uses if not _legacy_sale(r)]
        if (any(not r.get('conditional') for r in removed) or not _strip_caps(plan,'review',removed)
                or not _strip_caps(plan,'reviewWithoutChoices',[r for r in removed if not r.get('choiceId')])):
            advice['needsUpdatedReservations'] = True
    if examples:
        advice['reasons'] = [r for r in reasons if not _legacy_sale(r)]
    # Detailed plans enumerate every source. Compact-only exports provide up to
    # two examples, so leave unaccounted-for counts intact for manual review.
    evidence = removed or examples
    counts = advice.get('reasonCounts') or {}
    if not removed and type(counts.get('conditional')) is not int:
        advice['needsUpdatedReservations'] = True
    for row in evidence:
        if not (row.get('conditional') or row.get('scope') == 'conditional'):
            advice['needsUpdatedReservations'] = True
            continue
        scope = _scope(row)
        for key in ('conditional',scope):
            if type(counts.get(key)) is int and counts[key] > 0:
                counts[key] -= 1
    if counts.get('conditional') == 0:
        for key in ('conditionalNow','conditionalFuture'):
            if key in counts:
                counts[key] = 0
    if not plan and counts.get('conditional') and not any(r.get('scope') == 'conditional' for r in advice['reasons']):
        advice['needsUpdatedReservations'] = True


def surplus_quest_sales(item, decision):
    """Only a qualified scanned surplus can advance a targeted trader sale."""
    if not decision.get('sell'):
        return []
    notes = []
    for row in ((item.get('advice') or {}).get('sale') or {}).get('taskSales', []):
        if row.get('fiR') == 'required':
            available = decision.get('sellPools', {}).get('foundInRaid',0)
        elif row.get('fiR') == 'unrestricted':
            available = decision['sell']
        else:
            continue
        if type(row.get('count')) is int:
            available = min(available,row['count'])
        if available > 0:
            notes.append(f"{row['objective']} · {row['label']} · up to {available} surplus {'copy' if available == 1 else 'copies'}")
    return notes
