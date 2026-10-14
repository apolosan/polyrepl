# src/sbcl/bridge.lisp
# RF-LP-29..40: SBCL (Common Lisp 2.4 LTS) bridge for polyrepl.
# Mirrors src/python/bridge.py: reads commands from stdin, executes via eval,
# emits sentinel-prefixed output.

(defpackage polyrepl-bridge
  (:use :cl))
(in-package :polyrepl-bridge)

(defconstant +sentinel-prefix+ "LISPREPL")
(defvar *agent-state* (make-hash-table :test #'equal))

(defun safe-eval (expr)
  "Evaluate EXPR, return (values result-string nil) or (nil error-string)."
  (handler-case
      (let ((result (eval (read-from-string expr))))
        (values (format nil "~A" result) nil))
    (error (c) (values nil (format nil "~A" c)))))

(defun emit (nonce kind payload)
  "Print a sentinel line: <<LISPREPL:<nonce>:<KIND>:<payload>>>."
  (format t "<<~A:~A:~A:~A>>~%" +sentinel-prefix+ nonce kind payload)
  (force-output t))

(defun read-line-or-nil ()
  (read-line *standard-input* nil nil))

((defun bridge-dir ()
  (or *load-truename* *default-pathname-defaults*))

(defun load-helpers ()
  (let ((path (make-pathname :defaults (bridge-dir) :name "helpers" :type "lisp")))
    (when (probe-file path) (load path))))

(defun prelude-loop ()()
  "Drain the prelude that the host sends before normal commands."
  (loop for line = (read-line-or-nil)
        while (and line (not (search "polyrepl-prelude-end" line :test #'string=)))
        count line into n
        finally (return n)))

(defun main ()
  (let ((*read-default-float-format* 'double-float))
    (prelude-loop)
    (loop
      (let* ((raw (read-line-or-nil)))
        (when raw
          (multiple-value-bind (nonce expr)
              (let ((parts (uiop:split-string raw :separator " " :limit 2)))
                (values (first parts)
                        (if (second parts) (second parts) "")))
            (declare (ignore-errors (ignorable)))
            (multiple-value-bind (result err)
                (safe-eval expr)
              (if err
                  (emit nonce "ERR" err)
                  (emit nonce "OK" result)))))))))

(main)
