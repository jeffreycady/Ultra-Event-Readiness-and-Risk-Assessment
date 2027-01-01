#!/usr/bin/env python3
"""
Parses questions-and-learning-links.csv into a JSON structure grouped by
category id -> variant key -> {questions, actions, resources}.
This is an intermediate format; the Node build script (rebuild_from_csv.js) merges it into the
tool's existing CATEGORIES/RESOURCES objects (preserving fields the CSV
doesn't capture, like taglines and remediation summaries).

Usage: python3 csv_to_json.py <questions.csv> <out.json>
"""
import csv
import json
import sys

WARN_COL = 'Warning Answers (pipe-delimited)'  # answers that set off the red warning, copied exactly from the options
STEP_COL = 'Warning First Step'                # what the warning tells the athlete to do first
SHOW_COL = 'Show If Risky (Y/N)'               # one poor answer here shows on the results page even if the checkpoint scores Low

def main(csv_path, out_path):
    with open(csv_path, newline='', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))

    # structure: data[category_id][variant_key] = {questions: [], actions: [], article: {}, video: {}}
    data = {}

    # Every list a category can have, made the first time a row mentions it.
    def bucket(cat_id, variant):
        data.setdefault(cat_id, {})
        data[cat_id].setdefault(variant, {'questions': [], 'actions': [], 'article': None, 'video': None})
        return data[cat_id][variant]

    errors = []

    # Without these columns the red warning would vanish without a word, so a file that lacks them is refused.
    for col in (WARN_COL, STEP_COL, SHOW_COL):
        if rows and col not in rows[0]:
            errors.append(f'Line 1: missing column {col!r}')

    for i, r in enumerate(rows, start=2):  # row 2 = first data row (1 = header)
        row_type = r['Row Type'].strip()
        cat_id = r['Category ID'].strip()
        variant = r['Variant Key'].strip()  # '' for no-variant categories
        if not cat_id:
            errors.append(f'Line {i}: missing Category ID')
            continue

        b = bucket(cat_id, variant)

        if row_type == 'Question':
            opts_raw = r['Options (pipe-delimited)']
            opts = [o.strip() for o in opts_raw.split('|')]
            if len(opts) < 2:
                errors.append(f'Line {i}: question has fewer than 2 options: {r["Text"][:50]}')
                continue
            q = {'q': r['Text'].strip(), 'opts': opts}
            na = r['NA Option #'].strip()
            if na:
                try:
                    na_int = int(na)
                    if na_int < 1 or na_int > len(opts):
                        errors.append(f'Line {i}: NA Option # {na_int} out of range for {len(opts)} options')
                    else:
                        q['naIndex'] = na_int - 1
                except ValueError:
                    errors.append(f'Line {i}: NA Option # is not a number: {na!r}')
            info = r['Informational Only (Y/N)'].strip().upper()
            if info == 'Y':
                q['info'] = True
            elif info not in ('', 'N'):
                errors.append(f'Line {i}: Informational Only should be Y or N, got {info!r}')
            # Matched by the answer's full text, so rewording an answer here without rewording its warning stops the build.
            warn = [w.strip() for w in (r.get(WARN_COL) or '').split('|') if w.strip()]
            step = (r.get(STEP_COL) or '').strip()
            if bool(warn) != bool(step):
                errors.append(f'Line {i}: a warning needs both its answers and its first step')
            for w in warn:
                if w not in opts:
                    errors.append(f'Line {i}: warning answer is not one of the options: {w!r}')
                elif q.get('naIndex') == opts.index(w):
                    errors.append(f'Line {i}: "Not applicable" cannot set off a warning')
                else:
                    q.setdefault('serious', []).append(opts.index(w))
            if warn:
                q['seriousStep'] = step
            show = (r.get(SHOW_COL) or '').strip().upper()
            if show == 'Y':
                q['watch'] = True
            elif show not in ('', 'N'):
                errors.append(f'Line {i}: {SHOW_COL} should be Y or N, got {show!r}')
            b['questions'].append(q)

        elif row_type == 'Checklist Item Link':
            b['actions'].append({'text': r['Text'].strip(), 'url': r['URL'].strip()})

        elif row_type == 'Learn More - Article':
            b['article'] = {'title': r['Text'].strip(), 'url': r['URL'].strip(), 'source': r['Source'].strip()}

        elif row_type == 'Learn More - Video':
            b['video'] = {'title': r['Text'].strip(), 'url': r['URL'].strip()}

        elif row_type == 'Research Evidence':
            pass  # shown on the website questions page only; not part of the tool's data model

        elif row_type == 'Calculation Formula':
            pass  # explanatory only, not part of the editable data model

        else:
            errors.append(f'Line {i}: unrecognized Row Type: {row_type!r}')

    # All mistakes are shown at once, and nothing is written, so a bad file never reaches the page.
    if errors:
        print('PARSE ERRORS:', file=sys.stderr)
        for e in errors:
            print(' -', e, file=sys.stderr)
        sys.exit(1)

    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    print(f'Parsed {len(rows)} rows across {len(data)} categories -> {out_path}')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
