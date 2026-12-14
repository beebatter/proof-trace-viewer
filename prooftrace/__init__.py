"""Portable proof search viewer with an opt-in local runtime."""
from .analysis import Dataset, analyze, compare
from .producer import TraceWriter
from .report import save_report

__version__ = "1.0.0rc15"
__all__ = ["save_report", "TraceWriter", "Dataset", "analyze", "compare"]
