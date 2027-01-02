import { AlignTool } from './AlignTool';
import { ArcTool } from './ArcTool';
import { CircleTool } from './CircleTool';
import { DimensionTool } from './DimensionTool';
import { EraserTool } from './EraserTool';
import { FilletTool } from './FilletTool';
import { SweepTool } from './SweepTool';
import { LineTool } from './LineTool';
import { LoopCutTool } from './LoopCutTool';
import { MoveTool } from './MoveTool';
import { createNavigationTools } from './NavigationTool';
import { OffsetTool } from './OffsetTool';
import { PaintTool } from './PaintTool';
import { PolygonTool } from './PolygonTool';
import { ProtractorTool } from './ProtractorTool';
import { PushPullTool } from './PushPullTool';
import { RectangleTool } from './RectangleTool';
import { RotateTool } from './RotateTool';
import { ScaleTool } from './ScaleTool';
import { SectionPlaneTool } from './SectionPlaneTool';
import { SelectTool } from './SelectTool';
import { TapeTool } from './TapeTool';
import { TextTool } from './TextTool';
import type { Tool } from './Tool';

/** Every tool, in the tool palette's groups. */
export interface ToolGroups {
  basics: Tool[];
  draw: Tool[];
  modify: Tool[];
  construct: Tool[];
  annotate: Tool[];
  materials: Tool[];
  navigation: Tool[];
}

export interface PaletteGroup {
  name: string;
  tools: Tool[];
}

/** The groups in the order the palette shows them, with the names the Customize Toolbar dialog heads them with. */
export function paletteGroups(g: ToolGroups): PaletteGroup[] {
  return [
    { name: 'Basic', tools: g.basics },
    { name: 'Draw', tools: g.draw },
    { name: 'Modify', tools: g.modify },
    { name: 'Construction', tools: g.construct },
    { name: 'Annotation', tools: g.annotate },
    { name: 'Materials', tools: g.materials },
    { name: 'Camera', tools: g.navigation },
  ];
}

export function createTools(): ToolGroups {
  return {
    basics: [new SelectTool(), new LineTool(), new EraserTool()],
    draw: [new RectangleTool(), new CircleTool(), new PolygonTool(), new ArcTool()],
    modify: [
      new PushPullTool(),
      new MoveTool(),
      new RotateTool(),
      new AlignTool(),
      new ScaleTool(),
      new FilletTool(),
      new LoopCutTool(),
    ],
    construct: [new OffsetTool(), new SweepTool(), new TapeTool(), new ProtractorTool(), new SectionPlaneTool()],
    annotate: [new DimensionTool(), new TextTool()],
    materials: [new PaintTool()],
    navigation: createNavigationTools(),
  };
}
