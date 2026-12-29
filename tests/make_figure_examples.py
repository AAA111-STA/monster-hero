"""Synthetic charts solely for browser QA."""

import matplotlib as mpl
import numpy as np

mpl.use("Agg")
from pathlib import Path

from matplotlib import pyplot as plt

root = Path("build/qa/studio-audit")
mpl.rcParams.update(
    {
        "font.size": 10,
        "font.family": "Arial",
        "svg.fonttype": "none",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.linewidth": 1,
        "xtick.direction": "out",
        "ytick.direction": "out",
    }
)
rng = np.random.default_rng(174)
x = np.linspace(0, 1, 140)
for i in range(4):
    fig, ax = plt.subplots(figsize=(4.6, 2.8))
    if i == 0:
        y = 35 - 4 * x + rng.normal(0, 0.72, 140)
        ax.scatter(x, y, c="#2679a7", s=16, alpha=0.62, edgecolors="none")
        ax.plot([0, 1], [35, 31], color="#a13528", linewidth=1.6)
        ax.set(xlabel="Vegetation cover", ylabel="Temperature (°C)")
    if i == 1:
        for a, c, t in [(1, "#007a65", "Water"), (1.35, "#d48b27", "Land")]:
            v = np.sin((x - 0.25) * np.pi * 2) * 6 * a + 18 * a
            ax.plot(x * 11 + 1, v, color=c, label=t)
            ax.fill_between(x * 11 + 1, v - 1.8, v + 1.8, color=c, alpha=0.15)
        ax.set(
            xlabel="Month",
            ylabel="Mean LST (°C)",
            xlim=(1, 12),
            xticks=[1, 3, 5, 7, 9, 11],
        )
        ax.legend(frameon=False, loc="upper right", fontsize=8)
    if i == 2:
        ax.barh(
            ["Elevation", "Slope", "Albedo", "Canopy", "Water"],
            [0.12, 0.15, 0.18, 0.22, 0.33],
            color=["#bdd8ea", "#8cbfd6", "#5498b6", "#2e7193", "#154d6d"],
            height=0.68,
        )
        ax.set(xlabel="Relative importance", xlim=(0, 0.38))
    if i == 3:
        z = np.linspace(-2, 2, 40)
        ax.contourf(
            z,
            z,
            np.exp(-((z[:, None] + 0.8) ** 2) - (z - 0.4) ** 2)
            - np.exp(-((z[:, None] - 0.9) ** 2) - (z + 0.8) ** 2),
            levels=16,
            cmap="RdBu_r",
        )
        ax.set(xlabel="East – west coordinate", ylabel="North – south")
    fig.subplots_adjust(left=0.195, bottom=0.205, right=0.962, top=0.946)
    fig.savefig(root / ("panel" + str(i) + (".png" if i == 2 else ".svg")), dpi=180)
    plt.close(fig)
