"""Geometry and support regressions, independent of the private BSP inputs."""
import unittest
from types import SimpleNamespace

import numpy as np

from bake import triangles
from ladders import ladders
from lighting import shade_faces, terrain_points
from props import _replacement
from support import fit_props


class BakeTest(unittest.TestCase):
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
