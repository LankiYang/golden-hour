"""Check static assemblies against rendered triangles, independent of collision proxies."""
import fcl
import numpy as np

# Smaller than a rung or a modelling seam. Compare actual surfaces, so a
# bookshelf can stand on a platform and a cable can hang from another prop.
SEAM = .01


def _body(points):
    xyz = np.ascontiguousarray(points, dtype=float).reshape(-1, 3)
    ids = np.arange(len(xyz), dtype=np.int32).reshape(-1, 3)
    mesh = fcl.BVHModel()
    mesh.beginModel(len(ids), len(xyz))
    mesh.addSubModel(xyz, ids)
    mesh.endModel()
    return fcl.CollisionObject(mesh)


def _nearest(a, b):
    result = fcl.DistanceResult()
    gap = fcl.distance(a, b, fcl.DistanceRequest(enable_nearest_points=True), result)
    start, end = result.nearest_points
    return gap, end - start


def fit_props(brushes, instances):
    """Settle small gaps as a group, keeping every prop and collider aligned."""
    world = _body(np.concatenate(brushes))
    bodies, extents, gaps = [], [], []
    for _, parts, _ in instances:
        xyz = np.concatenate([v for _, v, _ in parts])
        bodies.append(_body(xyz))
        extents.append((xyz.min(0), xyz.max(0)))
        gaps.append(_nearest(bodies[-1], world))

    # Link touching parts (stacked crates, rail sections, etc.) before moving
    # anything. Never snap each rail of an assembly to a different surface.
    graph = [[] for _ in instances]
    lowers, uppers = np.array(extents).transpose(1, 0, 2)
    for i, body in enumerate(bodies):
        lo, hi = extents[i]
        near = np.all((lowers[:i] < hi+SEAM) & (uppers[:i] > lo-SEAM), axis=1)
        for j in np.flatnonzero(near):
            if _nearest(body, bodies[j])[0] <= SEAM:
                graph[i].append(j)
                graph[j].append(i)

    visited, adjusted = set(), 0
    for i in range(len(bodies)):
        if i in visited:
            continue
        group = [i]
        visited.add(i)
        for index in group:
            for other in graph[index]:
                if other not in visited:
                    visited.add(other)
                    group.append(other)
        gap, shift = min((gaps[j] for j in group), key=lambda x: x[0])
        if gap <= SEAM:
            continue
        if gap > .45:
            raise ValueError(f"Unsupported assembly {instances[i][0]} at {lowers[i]}: {gap:.3f}m")
        for j in group:
            _, parts, boxes = instances[j]
            for _, vertices, _ in parts:
                vertices += shift
            for box in boxes:
                for field in ("min", "max"):
                    box[field] = (box[field] + shift).round(4).tolist()
        # Verify actual post-fit contact, not merely the proposed offset.
        nearest = min(group, key=lambda j: gaps[j][0])
        fitted = _body(np.concatenate([v for _, v, _ in instances[nearest][1]]))
        if _nearest(fitted, world)[0] > SEAM:
            raise ValueError(f"Detached prop after fitting {instances[nearest][0]}")
        adjusted += len(group)
    return {"checkedInstances": len(instances), "adjustedInstances": adjusted}
