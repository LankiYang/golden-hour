"""Geometry and support regressions, independent of the private BSP inputs."""
import unittest
from collections import defaultdict
from types import SimpleNamespace

import numpy as np

from PIL import Image

from bake import pack_swatches, triangles
from cables import cables
from favela_palms import plant, texture as palm_atlas
from ladders import ladders
from lighting import shade_faces, terrain_points
from navigation import _Floor
from physics import _convex_boxes
from props import Model, _replacement
from support import fit_props


class BakeTest(unittest.TestCase):
    def test_palm_batch_has_cutout_fronds_and_solid_bark_without_colliders(self):
        atlas, mode = palm_atlas()
        self.assertEqual(mode, "MASK")
        alpha = np.asarray(atlas)[:, :, 3]
        tree = plant(Model(), [-2400, -1600, 0])
        self.assertFalse(tree.boxes)
        [(key, xyz, uv)] = tree.meshes
        self.assertEqual(key, "gh/palm")
        self.assertTrue(np.isfinite(xyz).all())
        self.assertEqual(len(xyz), len(uv))
        self.assertTrue(((uv > 0) & (uv < 1)).all())
        # The bark occupies the right edge of the sheet. No frond triangle
        # should bridge the two regions and pick up a solid rectangular patch.
        bark = uv[:, 0].reshape(-1, 3) >= 376 / atlas.width
        self.assertTrue(bark.any() and not bark.all())
        np.testing.assert_array_equal(bark.any(axis=1), bark.all(axis=1))
        self.assertTrue((alpha[:, 376:] == 255).all())
        self.assertEqual(set(np.unique(alpha[:, :376])), {0, 255})

    def test_swatch_atlas_preserves_materials_at_uv_boundaries(self):
        keys = ['dark', 'light', 'leaf', 'stem']
        groups, images = defaultdict(list), {}
        for i, key in enumerate(keys):
            images[key] = Image.new('RGB', (16, 16), (i*60, 91, 42)), 'OPAQUE'
            part = np.zeros((3, 10))
            part[:, 3:5] = [[0, 0], [1, 1], [.5, .25]]
            groups[key].append(part)
        pack_swatches(groups, images, keys)
        self.assertEqual(list(groups), ['gh/matte'])
        sheet, mode = images['gh/matte']
        self.assertEqual(mode, 'OPAQUE')
        for i, part in enumerate(groups['gh/matte']):
            for u, v in part[:, 3:5]:
                x, y = round(u*sheet.width), round(v*sheet.height)
                for d in (-4, 0, 4):
                    self.assertEqual(sheet.getpixel((x+d, y+d)), (i*60, 91, 42))

    def test_authored_planar_faces_need_no_light_sampling_subdivision(self):
        bsp = SimpleNamespace(polygon=lambda i: np.array([
            [0., 0., 0.], [512., 0., 0.], [512., 512., 0.], [0., 512., 0.]]))
        normal = np.array([0., 0., 1.])
        coarse = triangles(bsp, 0, {}, normal, subdivisions=0)
        dense = triangles(bsp, 0, {}, normal)
        self.assertEqual(len(coarse), 6)
        self.assertGreater(len(dense), len(coarse))
        for mesh in (coarse, dense):
            a, b, c = mesh.reshape(-1, 3, 3).transpose(1, 0, 2)
            self.assertEqual(np.sum(np.cross(b-a, c-a) @ normal) / 2, 512**2)

    def test_sheared_road_meets_lower_slope_across_its_width(self):
        # An 8 m uphill road that shifts sideways by 2.5 m. Its kerbs
        # turn diagonally while the seam at z=0 remains level.
        corners = np.array([(x + 2.5*end, y + 1.2*end, -8.*end)
                            for end in (0, 1) for x in (-2.75, 2.75) for y in (-.85, 0)])
        # Normals passed by the BSP loader are still in Source coordinates.
        normals = np.array([[1., -.3125, 0], [0, 1., 0], [0, -.15, 1.]])
        normals /= np.linalg.norm(normals, axis=1, keepdims=True)
        road = list(_convex_boxes(corners, np.vstack((normals, -normals)), False))
        road.extend({'min': [-3., -2., .5*i], 'max': [3., -.175*i, .5*i+.5], 'noMove': False}
                    for i in range(6))
        floor = _Floor(road)
        for x in (-2., 0., 2.):
            start = (x, -.875, 2.9)
            end = floor.walk(start, 0., -3.5, 70)
            self.assertIsNotNone(end)
            self.assertGreater(end[1], 0)
            self.assertEqual(floor.walk(end, 0., 3.5, 70), start)

    def test_wire_sags_between_real_supports_and_skips_missing_fittings(self):
        # Two vertical posts and an unsupported lead. Coordinates in metres.
        left = np.array([[0., 3., -1.], [0., 5., -1.], [0., 4., 1.]])
        right = left + [10., 0., 0.]
        rope = dict(classname='move_rope', origin='.08 4 0', NextKey='end', Width='0.05', Slack='1')
        end = dict(classname='keyframe_rope', origin='9.95 4 0', targetname='end')
        bsp = SimpleNamespace(entities=[rope, end], to_world=lambda p: p, unit=1.)
        self.assertEqual(list(cables(bsp, [left], [])), [])
        [(material, points, uv)] = list(cables(bsp, [left], [('wood', right, None)]))
        self.assertEqual(material, 'gh/metal_dark')
        self.assertEqual(points.shape[0], uv.shape[0])
        self.assertLess(points[:, 0].min(), .025)
        self.assertGreater(points[:, 0].max(), 9.975)
        self.assertLess(points[:, 1].min(), 3.7)
        self.assertTrue(np.isfinite(points).all())

    def test_displaced_lightmap_tracks_rotated_terrain(self):
        grid = np.array([[[10., 4., 1.], [10., 2., 3.]], [[12., 4., 5.], [12., 2., 7.]]])
        axes = np.array([[.5, 0., 0., -1.], [0., -.5, 0., 5.]])
        samples = np.array([[4., 3.], [4.5, 3.5], [5., 4.]])
        np.testing.assert_allclose(terrain_points(grid, samples, axes),
                                   [[10., 4., 1.], [11., 3., 4.], [12., 2., 7.]])

    def test_baked_shadow_and_atlas_padding(self):
        class Overhang:
            def run(self, origins, rays, dists=None, query=None):
                if dists is not None:
                    return dists
                return np.where(origins[:, 0] < 0, 1., 1e30)

        points = np.array([[-1., 0., 0.], [1., 0., 0.]])
        normals = np.tile([0., 1., 0.], (2, 1))
        atlas = np.full((4, 5), 160, dtype='u1')
        shade_faces(atlas, Overhang(), [(0, 0, 2, 1, points, normals)], np.array([0., 1., 0.]), 'rust')
        self.assertLess(atlas[1, 1], atlas[1, 2])
        np.testing.assert_array_equal(atlas[:3, :4], np.pad(atlas[1:2, 1:3], 1, mode='edge'))
        self.assertTrue(np.all(atlas[:, 4] == 160))

    def test_rust_barrels_reach_sand_without_extra_triangles(self):
        load = _replacement("pallet_barrels_water01_break02", 0, arena="rust")
        plain = _replacement("pallet_barrels_water01", 0, arena="rust")
        # The sand below the raised placement varies by three Source units.
        self.assertLessEqual(min(p[:, 2].min() for _, p, _ in load.meshes), -12.)
        self.assertLessEqual(sum(len(p) for _, p, _ in load.meshes),
                             sum(len(p) for _, p, _ in plain.meshes))

    def test_visible_side_for_opposing_wall_planes(self):
        # VBSP planes already face the viewer on opposite sides of a wall.
        quad = np.array([[0., 0., 0.], [0., 0., 3.], [0., 4., 3.], [0., 4., 0.]])
        for sign in (-1, 1):
            for ordered in (quad, quad[::-1]):
                normal = np.array([sign, 0, 0])
                bsp = SimpleNamespace(polygon=lambda i: ordered)
                mesh = triangles(bsp, 0, {}, normal).reshape(-1, 3, 3)
                a, b, c = mesh.transpose(1, 0, 2)
                self.assertTrue(np.all(np.cross(b-a, c-a) @ normal > 0))

    def test_brackets_reach_walls_on_both_axes(self):
        for axis in (0, 2):
            for arena, normal in (("rust", -1), ("crash", 1)):
                wall = np.array([[-2., -2., 0.], [2., -2., 0.], [0., 6., 0.]])
                lo, hi = np.array([-.3, 0., -.025]), np.array([.3, 3., .025])
                if axis == 0:
                    wall, lo, hi = wall[:, ::-1], lo[::-1], hi[::-1]
                wall[:, axis] = -normal*.32
                obj = SimpleNamespace(id=arena, unit=.0254)
                world = {"colliders": [{"ladder": True, "min": lo, "max": hi}]}
                parts = list(ladders(obj, world, [wall]))
                depth = np.concatenate([v[:, axis] for _, v, _ in parts])*normal
                self.assertLessEqual(depth.min(), -.32)
                self.assertLess(depth.max(), .06)

    def test_open_tower_uses_thin_crossbeams(self):
        obj = SimpleNamespace(id="killhouse", unit=.0254)
        world = {"colliders": [{"ladder": True, "min": [-.025, 0., -.3], "max": [.025, 7.112, .3]}]}
        beam = np.array([[.4, 0., -1.], [.4, 0., 1.], [.4, .14, 1.],
                         [.4, 0., -1.], [.4, .14, 1.], [.4, .14, -1.]])
        levels = [.23, 3.28, 6.80]
        parts = ladders(obj, world, [beam + [0., h, 0.] for h in levels])
        points = np.concatenate([v for _, v, _ in parts])
        tips = points[points[:, 0] >= .4]
        for side in (-1, 1):
            heights = tips[tips[:, 2]*side > 0, 1]
            for h in levels:
                self.assertTrue(np.any((heights > h) & (heights < h+.14)))
        with self.assertRaisesRegex(ValueError, "Unsupported ladder rail"):
            list(ladders(obj, world, [beam + [2., 0., 0.]]))

    def test_stack_and_collision_move_together(self):
        floor = np.array([[-2., 0, -2], [2., 0, -2], [0., 0, 2]])
        upright = np.array([[0., .2, 0], [0., 1.2, 0], [1., .2, 0]])
        above = upright + [0., 1., 0.]
        box = dict(min=[0., .2, 0.], max=[1., 1.2, 0.])
        objects = [('lower', [('steel', upright, None)], [box]), ('upper', [('steel', above, None)], [])]
        result = fit_props([floor], objects)
        self.assertEqual(result['adjustedInstances'], 2)
        np.testing.assert_allclose(upright[0], [0, 0, 0], atol=1e-6)
        np.testing.assert_allclose(above[0], [0, 1, 0], atol=1e-6)
        self.assertEqual(box['min'], [0, 0, 0])
        self.assertEqual(box['max'], [1, 1, 0])
        self.assertEqual(fit_props([floor], objects)['adjustedInstances'], 0)
        with self.assertRaisesRegex(ValueError, "Unsupported assembly"):
            fit_props([floor], objects[1:])


if __name__ == '__main__':
    unittest.main()
