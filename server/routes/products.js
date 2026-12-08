import { Router } from 'express'
import { createCategory, createProduct, deleteCategory, deleteProduct, getProductDetails, listCategories, listProducts, updateProduct } from '../controllers/productsController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { categorySchema, productSchema, productUpdateSchema } from '../validation/schemas.js'

export const productsRouter = Router()
productsRouter.use(requireAuth)
productsRouter.get('/', listProducts)
productsRouter.get('/:id/details', getProductDetails)
productsRouter.post('/', validate(productSchema), createProduct)
productsRouter.put('/:id', validate(productUpdateSchema), updateProduct)
productsRouter.patch('/:id', validate(productUpdateSchema), updateProduct)
productsRouter.delete('/:id', deleteProduct)

export const categoriesRouter = Router()
categoriesRouter.use(requireAuth)
categoriesRouter.get('/', listCategories)
categoriesRouter.post('/', validate(categorySchema), createCategory)
categoriesRouter.delete('/:id', deleteCategory)
