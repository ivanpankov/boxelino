---
description: "Present a model in Boxelino with display styles, shadows, section planes and scenes that remember a view."
---

# Presenting a model

## Styles

**View → Styles** changes how the model is drawn, not the model itself. Choose a preset: Default,
Shaded, Architectural, Hidden Line, Monochrome, X-ray or Construction. Or set the switches yourself:
edges, profile edges, dashed back edges, hidden line, monochrome, X-ray, sky, ground and section
cuts.

The style is saved with the file. Changing it is not an undo step.

A style decides what is drawn; your [theme](./preferences.md#preferences) decides the colours:

- In both themes, edges are thin dark lines on faces, and hidden and soft edges are grey when
  **Hidden Geometry** shows them.
- A line with no face is drawn in ink (dark in the light theme, light in the dark one), so that it
  shows against the sky and the ground.
- In the dark theme, faces without a material are toned down, and **Hidden Line** draws dark faces
  with light edges.
- The selection is blue, on faces and edges alike. The edge under the pointer is a lighter blue;
  a face lights up only once it is selected.

## Shadows

**View → Shadows** opens the panel; **View → Shadows On** switches shadows on and off. They are off
at first.

Place the sun in one of two ways, chosen under **Sun from**:

- **Date and time:** date, time, latitude, longitude, offset from UTC and the angle of north;
- **Azimuth and elevation:** two sliders.

## Section planes

A section plane cuts the model open so that you can see inside. Nothing is removed: what lies on
one side is only hidden, and cannot be picked. Cut edges are drawn thick.

1. Choose **Section Plane** in the palette or the **Tools** menu.
2. Click a face. A plane is placed on it, facing you: it cuts away the side you are looking from,
   so there is nothing cut yet.
3. Type a distance and press `Enter` to move it into the model, or use **Move** (it moves only
   straight in and out). **Rotate** turns it.

![A room with thick walls and no roof, its front cut away by a section plane: the plane is a tinted
rectangle with a blue outline, the inside of the room shows behind it, and the cut edges of the walls
and floor are thick.](./images/section-plane.png)

One plane is active at a time in the model, and one inside each group or component. Use **Edit →
Activate Section Plane** and **Deactivate Section Plane**, or the buttons on its Outliner row, which
also rename, delete and hide it. **View → Section Planes** shows or hides the planes themselves
without changing the cut.

## Scenes

Scenes remember views of your model, shown as tabs at the top left of the 3D view.

- **+** saves the current view as a new scene.
- Click a tab to go back to it. Click the current tab again to deselect it: the view stays as it is
  and the buttons below go away.
- With a scene current, the circular arrow (**Update scene**) saves the view into it again, the
  pencil (**Rename scene**) names it, **◀ ▶** move it among the tabs and **✕** removes it. Hover a
  button to see what it does.

A scene remembers the camera and projection, the style, the hidden tags, the active section planes
and the sun. Each change to the scenes is an undo step; going to a scene is not.
