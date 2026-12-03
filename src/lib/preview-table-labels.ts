export interface LabelRect {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface PreviewTableLabel extends LabelRect {
    id: string;
    text: string;
    fullName: string;
    lines: string[];
    fontSize: number;
    lineHeight: number;
}
const intersects = (a: LabelRect, b: LabelRect) =>
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y;

// Conservative screen-pixel widths at 12px. The SVG also clips each name to its
// own table, so a long name can never cover an adjacent table or field row.
const textWidth = (text: string) =>
    Array.from(text).reduce(
        (width, char) =>
            width +
            ((char.codePointAt(0) ?? 0) > 255
                ? 12
                : /[MW@%&]/.test(char)
                  ? 11
                  : /[ilI .]/.test(char)
                    ? 4
                    : 7.5),
        0
    );

function wrapName(text: string, width: number, fontSize: number): string[] {
    const remaining = Array.from(text);
    const lines: string[] = [];
    while (remaining.length) {
        let length = 0,
            used = 0,
            boundary = 0;
        for (const char of remaining) {
            const next = (textWidth(char) * fontSize) / 12;
            if (used + next > width) break;
            used += next;
            length++;
            if (/[_ .-]/.test(char)) boundary = length;
        }
        if (!length) return [];
        if (length < remaining.length && boundary >= length * 0.4)
            length = boundary;
        lines.push(remaining.splice(0, length).join(''));
    }
    return lines;
}

export function previewTableLabels(
    tables: (LabelRect & {
        id: string;
        name: string;
        schema?: string | null;
        labelHeight?: number;
    })[],
    view: LabelRect,
    viewport: { width: number; height: number },
    obstacles: LabelRect[] = []
): PreviewTableLabel[] {
    const scale = viewport.width / view.width;
    if (!Number.isFinite(scale) || scale < 0.18) return [];
    const project = (box: LabelRect): LabelRect => ({
        x: (box.x - view.x) * scale,
        y: (box.y - view.y) * scale,
        width: box.width * scale,
        height: box.height * scale,
    });
    const frame = { x: 0, y: 0, ...viewport };
    const projected = new Map(tables.map((t) => [t.id, project(t)]));
    const occupied = obstacles
        .map(project)
        .filter((box) => intersects(box, frame));
    const labels: PreviewTableLabel[] = [];
    const counts = new Map<string, number>();
    for (const t of tables) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
    for (const table of [...tables].sort(
        (a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id)
    )) {
        const box = projected.get(table.id)!;
        if (box.width < 56 || !intersects(box, frame)) continue;
        const available = {
            ...box,
            height: (table.labelHeight ?? table.height) * scale,
        };
        const fullName = `${table.schema ? table.schema + '.' : ''}${table.name}`;
        const text = counts.get(table.name)! > 1 ? fullName : table.name;
        const padding = Math.max(6, 8 * scale);
        for (const fontSize of [12, 11, 10]) {
            const lines = wrapName(
                text,
                available.width - padding * 2,
                fontSize
            );
            const lineHeight = fontSize + 2;
            const height = lines.length * lineHeight;
            if (!lines.length || height > available.height - 4) continue;
            const width = Math.max(
                ...lines.map((line) => (textWidth(line) * fontSize) / 12)
            );
            const label = {
                x: available.x + (available.width - width) / 2,
                y: available.y + (available.height - height) / 2,
                width,
                height,
            };
            if (
                label.x < 0 ||
                label.y < 0 ||
                label.x + label.width > viewport.width ||
                label.y + label.height > viewport.height ||
                occupied.some((other) => intersects(label, other)) ||
                tables.some(
                    (other) =>
                        other.id !== table.id &&
                        intersects(label, projected.get(other.id)!)
                )
            )
                break;
            labels.push({
                ...label,
                id: table.id,
                text,
                fullName,
                lines,
                fontSize,
                lineHeight,
            });
            occupied.push(label);
            break;
        }
    }
    return labels;
}
