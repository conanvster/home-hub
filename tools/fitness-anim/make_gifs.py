#!/usr/bin/env python3
"""Генерує GIF усіх вправ у cloud/web/public/fitness/anim/<id>.gif.
Запуск: python3 tools/fitness-anim/make_gifs.py [id ...]"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from engine import render
from exercises import EX

out = os.path.join(os.path.dirname(__file__), "..", "..", "cloud", "web", "public", "fitness", "anim")
os.makedirs(out, exist_ok=True)
for k in (sys.argv[1:] or EX):
    path = os.path.join(out, f"{k}.gif")
    n, ms = render(EX[k], path)
    print(f"{k:16} {n:4} кадрів {ms/1000:5.1f} с {os.path.getsize(path)//1024:4} КБ")
