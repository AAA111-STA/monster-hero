"""Keep analysis grids separate from rounded display bounds."""

from affine import Affine
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
import numpy as np


class GridBounds(list):
    def __init__(self, bounds, transform, crs, shape):
        super().__init__(bounds)
        self.transform = transform
        self.crs = str(crs)
        self.shape = shape

    def scaled(self, shape):
        h, w = shape
        return self.transform * Affine.scale(self.shape[1] / w, self.shape[0] / h)


def grid(bounds, meta, shape):
    from spatial_reference import check_grid,spatial_crs
    crs=spatial_crs(meta.get("crs"))
    if meta.get("transform") is not None:
        check_grid(Affine(*meta["transform"][:6]),crs)
        return GridBounds(bounds, Affine(*meta["transform"][:6]), meta["crs"], shape)
    if not bounds or crs.to_epsg()!=4326:
        raise ValueError("栅格缺少原始仿射变换。无法从显示范围恢复投影网格，请重新导入。")
    return GridBounds(bounds, from_bounds(*bounds, shape[1], shape[0]), "EPSG:4326", shape)


def align(values, src, ref, method="nearest"):
    if src.shape == ref.shape and src.crs == ref.crs and src.transform == ref.transform:
        return values
    out = np.full(ref.shape, np.nan, dtype=np.float64)
    reproject(
        source=np.asarray(values, dtype=np.float64),
        destination=out,
        src_transform=src.transform,
        src_crs=src.crs,
        src_nodata=np.nan,
        dst_transform=ref.transform,
        dst_crs=ref.crs,
        dst_nodata=np.nan,
        resampling=Resampling[method],
    )
    return out


def pixel_lonlat(grid, cols, rows):
    """Transform pixel coordinates (already offset to centres if needed) to display CRS."""
    from pyproj import Transformer

    x, y = grid.transform * (cols, rows)
    return Transformer.from_crs(grid.crs, 4326, always_xy=True).transform(x, y)
