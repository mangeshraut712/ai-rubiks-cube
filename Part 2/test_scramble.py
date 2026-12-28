"""The CLI must verify exactly the scramble the caller supplied."""

import subprocess
import sys
import unittest
from pathlib import Path

from Cube import Cube


def run_solver(solver, *args):
    return subprocess.run(
        [sys.executable, str(Path(__file__).with_name("RubiksCube.py")), solver, *args],
        capture_output=True, text=True, timeout=10,
    )


class ScrambleTests(unittest.TestCase):
    def test_half_turns_are_two_quarter_turns(self):
        for face in "URFDLB":
            with self.subTest(face=face):
                self.assertEqual(Cube().apply_move(face + "2"), Cube().apply_moves([face, face]))

    def test_unknown_moves_are_not_noops(self):
        for token in ("typo", "U3", "R'2", "2", "F22"):
            with self.subTest(token=token), self.assertRaises(ValueError):
                Cube().apply_moves(["R", token])

    def test_both_solvers_process_all_arguments(self):
        for solver in ("bfs", "ids"):
            for args, expected in [(("",), []), (("U2",), ["U", "U"]), (("R", "F'"), ["R", "F'"])]:
                with self.subTest(solver=solver, args=args):
                    result = run_solver(solver, *args)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertIn(f"Scrambled state: {Cube().apply_moves(expected).state}", result.stdout)
                    self.assertIn(f"Moves: {len(expected)}\n", result.stdout)
                    self.assertIn("Verified: True", result.stdout)

    def test_bad_input_never_reaches_search(self):
        for solver in ("bfs", "ids"):
            for args in [(), ("R typo",), ("R", "typo")]:
                with self.subTest(solver=solver, args=args):
                    result = run_solver(solver, *args)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertTrue(result.stderr)
                    self.assertNotIn("Solving with", result.stdout)
                    self.assertNotIn("Verified:", result.stdout)
